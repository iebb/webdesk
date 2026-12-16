// Port of VallierDev/uu-remote-linux src/viewer/rtc.rs + wire.rs + input.rs + sdl.rs (GPL-3.0)
//
// Browser viewer for UU Remote. The gateway relays signaling over `wsUrl` (message set documented
// in plugins/uu/server/index.js); media and input go directly between this RTCPeerConnection and
// the UU host. All input is JSON sent as BINARY messages on CONTROL_DATA_CHANNEL (webrtc-rs
// `RTCDataChannel::send(&Bytes)`), protobuf control messages likewise.
import { loadT } from './i18n.js';
import { ClipboardSync, hostSupportsClipboard } from './clipboard.js'; // UI strings ("uu" namespace); see i18n.js for why it loads lazily

const CHANNELS = ['CONTROL_DATA_CHANNEL', 'TEXT_DATA_CHANNEL', 'STREAMER_DATA_CHANNEL', 'FILE_DATA_CHANNEL', 'BINARY_DATA_CHANNEL'];
const HEARTBEAT_MS = 30; // input.rs: official Mac sends every 30 ms; hosts release held input after 200 ms
const ECHO_TIMEOUT_MS = 30000; // session.rs: "CONTROL echo timed out"

// ---- protobuf wire (copy of plugins/uu/server/wire.js channel encoders) -------------------

function varint(n, out) {
  let v = BigInt(n);
  while (v >= 128n) { out.push(Number(v & 127n) | 128); v >>= 7n; }
  out.push(Number(v));
}
function pbInt(field, value, out) { varint(BigInt(field) << 3n, out); varint(value, out); }
function pbBytes(field, value, out) {
  const b = typeof value === 'string' ? Array.from(new TextEncoder().encode(value)) : Array.from(value);
  varint((BigInt(field) << 3n) | 2n, out); varint(b.length, out); for (const x of b) out.push(x);
}
function envelope(seq, kind, payload) { const out = []; pbInt(1, seq, out); pbBytes(kind, payload, out); return out; }
const VIEWER_FEATURES = [[1, 6], [2, 2], [3, 1], [4, 2], [6, 2], [7, 2], [8, 3], [9, 1]];
function sessionFeatures(clipboard) {
  const out = [];
  for (const [f, v] of VIEWER_FEATURES) if (f !== 8) pbInt(f, v, out);
  if (clipboard) pbInt(8, 3, out);
  return out;
}
/** wire.rs echo_request_with_clipboard: SimpleAction{action 0, FeatureFlag} in Message{seq, 3}. */
export function echoRequest(seq, clipboard = false) {
  const action = []; pbInt(1, 0, action); pbBytes(4, sessionFeatures(clipboard), action); return envelope(seq, 3, action);
}
/** wire.rs echo_response_with_clipboard: action 1, args {"seq": request}. */
export function echoResponse(seq, requestSeq, clipboard = false) {
  const action = []; pbInt(1, 1, action); pbBytes(2, `{"seq":${requestSeq}}`, action); pbBytes(4, sessionFeatures(clipboard), action);
  return envelope(seq, 3, action);
}
/** wire.rs request_video_track: RpcRequest case 15 (without it a second session gets no SPS/PPS/IDR). */
export function requestVideoTrack() {
  const header = []; pbInt(1, 2000001, header);
  const rpc = []; pbBytes(1, header, rpc); pbBytes(15, [], rpc);
  return envelope(2000001, 21, rpc);
}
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
/** wire.rs echo_request_seq: host echo request (SimpleAction action 0 / omitted). */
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
/** wire.rs echo_matches: host echo response for our request `seq`. */
export function echoMatches(data, seq) {
  let fields; try { fields = decodeWire(data); } catch { return false; }
  return fields.some((f) => {
    if (f.number !== 3 || f.type !== 'bytes') return false;
    let inner; try { inner = decodeWire(f.value); } catch { return false; }
    return inner.some((x) => x.number === 1 && x.type === 'varint' && x.value === 1n) && inner.some((x) => {
      if (x.number !== 2 || x.type !== 'bytes') return false;
      try { return JSON.parse(new TextDecoder().decode(x.value)).seq === seq; } catch { return false; }
    });
  });
}

// ---- input (input.rs) ----------------------------------------------------------------------

/** KeyboardEvent.code -> USB HID usage (= SDL scancode, which input.rs translates). */
const HID = (() => {
  const m = {};
  for (let i = 0; i < 26; i++) m[`Key${String.fromCharCode(65 + i)}`] = 4 + i;
  for (let i = 1; i <= 9; i++) m[`Digit${i}`] = 29 + i;
  m.Digit0 = 39;
  Object.assign(m, {
    Enter: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44, Minus: 45, Equal: 46, BracketLeft: 47, BracketRight: 48,
    Backslash: 49, IntlHash: 50, Semicolon: 51, Quote: 52, Backquote: 53, Comma: 54, Period: 55, Slash: 56, CapsLock: 57,
    PrintScreen: 70, ScrollLock: 71, Pause: 72, Insert: 73, Home: 74, PageUp: 75, Delete: 76, End: 77, PageDown: 78,
    ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82, NumLock: 83, NumpadDivide: 84, NumpadMultiply: 85,
    NumpadSubtract: 86, NumpadAdd: 87, NumpadEnter: 88, Numpad0: 98, NumpadDecimal: 99, IntlBackslash: 100,
    ContextMenu: 101, NumpadEqual: 103,
    ControlLeft: 224, ShiftLeft: 225, AltLeft: 226, MetaLeft: 227, OSLeft: 227,
    ControlRight: 228, ShiftRight: 229, AltRight: 230, MetaRight: 231, OSRight: 231,
  });
  for (let i = 1; i <= 12; i++) m[`F${i}`] = 57 + i;
  for (let i = 13; i <= 24; i++) m[`F${i}`] = 91 + i;
  for (let i = 1; i <= 9; i++) m[`Numpad${i}`] = 88 + i;
  return m;
})();

/** input.rs windows_vk. */
export function windowsVk(s) {
  if (s >= 4 && s <= 29) return 0x41 + s - 4;
  if (s >= 30 && s <= 38) return 0x31 + s - 30;
  if (s >= 58 && s <= 69) return 0x70 + s - 58;
  if (s >= 89 && s <= 97) return 0x61 + s - 89;
  if (s >= 104 && s <= 115) return 0x7c + s - 104;
  const t = {
    39: 0x30, 40: 0x0d, 41: 0x1b, 42: 8, 43: 9, 44: 0x20, 45: 0xbd, 46: 0xbb, 47: 0xdb, 48: 0xdd, 49: 0xdc, 51: 0xba, 52: 0xde,
    53: 0xc0, 54: 0xbc, 55: 0xbe, 56: 0xbf, 57: 0x14, 70: 0x2c, 71: 0x91, 72: 0x13, 73: 0x2d, 74: 0x24, 75: 0x21, 76: 0x2e,
    77: 0x23, 78: 0x22, 79: 0x27, 80: 0x25, 81: 0x28, 82: 0x26, 83: 0x90, 84: 0x6f, 85: 0x6a, 86: 0x6d, 87: 0x6b, 88: 0x0d,
    98: 0x60, 99: 0x6e, 101: 0x5d, 224: 0xa2, 225: 0xa0, 226: 0xa4, 227: 0x5b, 228: 0xa3, 229: 0xa1, 230: 0xa5, 231: 0x5c,
  };
  return t[s] ?? null;
}
/** input.rs mac_keycode (inverted SDL Darwin table). */
const MAC = {
  4: 0, 22: 1, 7: 2, 9: 3, 11: 4, 10: 5, 29: 6, 27: 7, 6: 8, 25: 9, 100: 10, 5: 11, 20: 12, 26: 13, 8: 14, 21: 15, 28: 16, 23: 17,
  30: 18, 31: 19, 32: 20, 33: 21, 35: 22, 34: 23, 46: 24, 38: 25, 36: 26, 45: 27, 37: 28, 39: 29, 48: 30, 18: 31, 24: 32, 47: 33,
  12: 34, 19: 35, 40: 36, 15: 37, 13: 38, 52: 39, 14: 40, 51: 41, 49: 42, 54: 43, 56: 44, 17: 45, 16: 46, 55: 47, 43: 48, 44: 49,
  53: 50, 42: 51, 41: 53, 231: 54, 227: 55, 225: 56, 57: 57, 226: 58, 224: 59, 229: 60, 230: 61, 228: 62, 108: 64, 99: 65, 85: 67,
  87: 69, 83: 71, 84: 75, 88: 76, 86: 78, 109: 79, 110: 80, 103: 81, 98: 82, 89: 83, 90: 84, 91: 85, 92: 86, 93: 87, 94: 88, 95: 89,
  96: 91, 97: 92, 62: 96, 63: 97, 64: 98, 60: 99, 65: 100, 66: 101, 68: 103, 104: 105, 107: 106, 105: 107, 70: 105, 71: 107,
  72: 113, 67: 109, 101: 110, 69: 111, 106: 113, 73: 114, 74: 115, 75: 116, 76: 117, 61: 118, 77: 119, 59: 120, 78: 121, 58: 122,
  80: 123, 79: 124, 81: 125, 82: 126,
};
export function macKeycode(s) { return MAC[s] ?? null; }

/** input.rs Input: de-duplicates aliased physical keys and held buttons; release_all on blur. */
export class InputState {
  constructor(mac) { this.mac = !!mac; this.keys = new Map(); this.buttons = new Set(); }
  key(code, down) {
    const scan = HID[code];
    if (scan === undefined) return null;
    const vk = this.mac ? macKeycode(scan) : windowsVk(scan);
    if (vk == null) return null;
    let changed;
    if (down) {
      // Already "held": its key-up was lost (macOS browsers drop key-ups while ⌘ is down).
      // Treat the new press as real instead of swallowing it; onKey sends a release first.
      if (this.keys.has(scan)) return null;
      const already = [...this.keys.values()].includes(vk);
      this.keys.set(scan, vk); changed = !already;
    } else {
      if (!this.keys.delete(scan)) return null;
      changed = ![...this.keys.values()].includes(vk);
    }
    return changed ? { action: down ? 'kbd_press' : 'kbd_release', key: vk } : null;
  }
  /** sdl.rs button(): Left=1, Right=2, Middle=16. DOM: 0 left, 1 middle, 2 right. */
  button(domButton, down) {
    const b = { 0: 1, 2: 2, 1: 16 }[domButton];
    if (b === undefined) return null;
    const changed = down ? !this.buttons.has(b) && !!this.buttons.add(b) : this.buttons.delete(b);
    return changed ? { action: down ? 'mouse_press' : 'mouse_release', button: b } : null;
  }
  /** Forget a key whose key-up never arrived; returns the release to send (or null). */
  unstick(code) {
    const scan = HID[code];
    if (scan === undefined || !this.keys.has(scan)) return null;
    const vk = this.keys.get(scan); this.keys.delete(scan);
    return [...this.keys.values()].includes(vk) ? null : { action: 'kbd_release', key: vk };
  }
  /** Release every held non-modifier key (used when ⌘/Meta goes up: their key-ups never came). */
  releaseNonModifiers() {
    const MODS = new Set([224, 225, 226, 227, 228, 229, 230, 231]);
    const out = [];
    for (const [scan, vk] of [...this.keys]) {
      if (MODS.has(scan)) continue;
      this.keys.delete(scan);
      if (![...this.keys.values()].includes(vk)) out.push({ action: 'kbd_release', key: vk });
    }
    return out;
  }
  releaseButtons() { const out = [...this.buttons].map((b) => ({ action: 'mouse_release', button: b })); this.buttons.clear(); return out; }
  releaseAll() {
    const out = [];
    for (const k of [...new Set(this.keys.values())].sort((a, b) => a - b)) out.push({ action: 'kbd_release', key: k });
    for (const b of this.buttons) out.push({ action: 'mouse_release', button: b });
    this.keys.clear(); this.buttons.clear();
    return out;
  }
  /** secure_input.rs {Ctrl+Alt+Del}: Ctrl, Alt, Del press then reverse release. */
  ctrlAltDel() {
    const [ctrl, alt, del] = this.mac ? [59, 58, 117] : [0xa2, 0xa4, 0x2e];
    return [['kbd_press', ctrl], ['kbd_press', alt], ['kbd_press', del], ['kbd_release', del], ['kbd_release', alt], ['kbd_release', ctrl]]
      .map(([action, key]) => ({ action, key }));
  }
}

/** input.rs Viewport::fit: the letterboxed picture inside an object-fit:contain element. */
export function contentRect(boxW, boxH, frameW, frameH) {
  if (!boxW || !boxH || !frameW || !frameH) return null;
  const scale = Math.min(boxW / frameW, boxH / frameH);
  const w = frameW * scale; const h = frameH * scale;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, width: w, height: h };
}
/** input.rs Viewport::motion: normalized absolute position, clamped to the picture. */
export function motion(rect, x, y) {
  if (!rect || rect.width <= 0 || rect.height <= 0 || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const c = (v) => Math.min(1, Math.max(0, v));
  return { action: 'mouse_move_absolute', abs_x: c((x - rect.x) / rect.width), abs_y: c((y - rect.y) / rect.height) };
}
/**
 * input.rs scroll: one notch = 120, positive y = wheel up, positive x = right.
 * DOM deltaY > 0 is down; pixel deltas use 100 px per notch, line deltas 3 lines per notch.
 */
export function wheel(deltaX, deltaY, deltaMode) {
  const per = deltaMode === 1 ? 3 : deltaMode === 2 ? 1 : 100;
  const dx = Math.round((deltaX / per) * 120); const dy = Math.round((-deltaY / per) * 120);
  if (dx === 0 && dy === 0) return null;
  return { action: 'mouse_scroll', delta_x: dx, delta_y: dy };
}
export function heartbeat() { return { heartbeat: 'kbd_heartbeat' }; }

/** Order H.264 first (packetization-mode=1, 42e01f as rtc.rs registers), keep RTX/RED/FEC, drop the rest. */
export function preferH264(codecs) {
  const h264 = codecs.filter((c) => /video\/h264/i.test(c.mimeType));
  if (h264.length === 0) return null;
  const score = (c) => {
    const f = c.sdpFmtpLine || '';
    return (/packetization-mode=1/.test(f) ? 0 : 2) + (/profile-level-id=42e01f/i.test(f) ? 0 : 1);
  };
  const extra = codecs.filter((c) => /video\/(rtx|red|ulpfec|flexfec)/i.test(c.mimeType));
  return [...h264.sort((a, b) => score(a) - score(b)), ...extra];
}

// ---- mount ---------------------------------------------------------------------------------

export async function mount(container, { device, wsUrl, onStatus, onClose, publicMode = true } = {}) {
  if (onStatus) onStatus(''); // this viewer draws its own status line
  const tr = await loadT();
  const enc = new TextEncoder();
  const root = document.createElement('div');
  root.tabIndex = 0;
  root.style.cssText = 'position:relative;width:100%;height:100%;background:#000;overflow:hidden;outline:none;user-select:none;touch-action:none;';
  const video = document.createElement('video');
  video.autoplay = true; video.playsInline = true; video.muted = true;
  video.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;cursor:default;';
  const audio = document.createElement('audio');
  audio.autoplay = true;
  const status = document.createElement('div');
  status.style.cssText = 'position:absolute;left:8px;bottom:8px;padding:4px 8px;border-radius:4px;background:rgba(0,0,0,.6);color:#eee;font:12px system-ui,sans-serif;pointer-events:none;max-width:80%;';
  const bar = document.createElement('div');
  bar.style.cssText = 'display:none;'; // the webdesk session toolbar provides these controls
  const cad = document.createElement('button');
  cad.type = 'button'; cad.textContent = 'Ctrl+Alt+Del'; cad.disabled = true;
  cad.style.cssText = 'font:12px system-ui,sans-serif;padding:3px 8px;opacity:.85;';
  bar.append(cad);
  root.append(video, audio, status, bar);
  container.append(root);

  let ws = null; let pc = null; let channels = []; let control = null;
  let viaServer = false;
  let input = null; let ready = false; let disposed = false;
  let stallTimer = null; let onVisibility = null;
  let heartbeatTimer = null; let echoTimer = null; let moveFrame = 0; let pendingMove = null;
  let remoteSet = false; const earlyCandidates = [];
  const setStatus = (text) => { status.textContent = text; status.style.display = text ? '' : 'none'; };
  setStatus(tr('uu.connecting', { name: device && device.name ? device.name : tr('uu.device') }));

  const sendWs = (m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
  const sendBin = (arr) => { if (control && control.readyState === 'open') control.send(Uint8Array.from(arr)); };
  // ---- clipboard (text, both directions) ----
  // Off on shared computers: remote text must not land in a shared PC's clipboard, and local text
  // must not leak to the host. On your own device: copy on the host -> it is in your clipboard;
  // ⌘/Ctrl+V in the viewer sends your clipboard first, then the keystroke.
  const clip = !publicMode && navigator.clipboard ? new ClipboardSync(decodeWire) : null;
  let clipHost = false; let pendingCopy = null; let pasting = null; const heldKeys = [];
  const textChannel = () => channels[1] && channels[1].readyState === 'open' ? channels[1] : control;
  const sendClip = (text) => { if (!clip || !clipHost) return; const ch = textChannel(); if (!ch || ch.readyState !== 'open') return; for (const m of clip.offer(text, input ? (input.mac ? 'mac' : 'windows') : null)) ch.send(Uint8Array.from(m)); };
  const writeLocal = (text) => navigator.clipboard.writeText(text).then(() => { pendingCopy = null; }, () => { pendingCopy = text; });
  const onClipMessage = (data) => {
    if (!clip) return;
    const { text, replies } = clip.receive(data);
    const ch = textChannel();
    for (const r of replies) if (ch && ch.readyState === 'open') ch.send(Uint8Array.from(r));
    if (text != null) writeLocal(text); // may need a user gesture: retried on the next click or key
  };
  const flushPendingCopy = () => { if (pendingCopy != null) writeLocal(pendingCopy); };
  // Read the local clipboard without prompting: only when the browser already allows it.
  const syncLocalQuietly = async () => {
    if (!clip || !clipHost || !document.hasFocus()) return;
    try { const p = await navigator.permissions.query({ name: 'clipboard-read' }); if (p.state !== 'granted') return; } catch { return; }
    try { sendClip(await navigator.clipboard.readText()); } catch { /* not allowed now */ }
  };
  const sendInput = (obj) => { if (ready && input && control && control.readyState === 'open') control.send(enc.encode(JSON.stringify(obj))); };

  const fatal = (message) => {
    setStatus(message);
    cleanup(false);
    if (!disposed && onClose) onClose(message); // the app shows Reconnect
  };

  // ---- peer connection ----
  async function startPeer(cfg) {
    viaServer = cfg.path === 'server';
    input = cfg.keyboard ? new InputState(cfg.keyboard === 'mac') : null;
    pc = new RTCPeerConnection({ iceServers: cfg.iceServers || [], iceTransportPolicy: cfg.iceTransportPolicy || 'all', bundlePolicy: 'max-bundle' });
    // rtc.rs: one recvonly video section (official Mac viewer may offer more) + one recvonly audio, then data channels.
    const vt = pc.addTransceiver('video', { direction: 'recvonly' });
    pc.addTransceiver('audio', { direction: 'recvonly' });
    try {
      if (vt.setCodecPreferences && window.RTCRtpReceiver && RTCRtpReceiver.getCapabilities) {
        const caps = RTCRtpReceiver.getCapabilities('video');
        const pref = caps && preferH264(caps.codecs);
        if (pref) vt.setCodecPreferences(pref);
      }
    } catch { /* keep browser defaults */ }
    const labels = Array.isArray(cfg.channels) && cfg.channels.length ? cfg.channels : CHANNELS;
    channels = labels.map((label) => { const dc = pc.createDataChannel(label, { ordered: true }); dc.binaryType = 'arraybuffer'; return dc; });
    control = channels[0];
    control.onopen = () => {
      // rtc.rs on_open: echo request (clipboard off), then the video-track RPC for desktop sessions.
      sendBin(echoRequest(1, !!clip));
      sendBin(requestVideoTrack());
      echoTimer = setTimeout(() => { if (!ready) fatal(tr('uu.echoTimeout')); }, ECHO_TIMEOUT_MS);
    };
    control.onclose = () => { ready = false; stopHeartbeat(); };
    control.onmessage = (ev) => {
      if (!(ev.data instanceof ArrayBuffer)) return;
      const data = new Uint8Array(ev.data);
      if (!ready && echoMatches(data, 1)) {
        ready = true; clearTimeout(echoTimer);
        clipHost = !!clip && hostSupportsClipboard(data, decodeWire);
        if (clipHost) syncLocalQuietly();
        setStatus(input ? '' : tr('uu.viewOnly'));
        cad.disabled = !input;
        startHeartbeat();
      }
      const req = echoRequestSeq(data);
      if (req != null) sendBin(echoResponse(1000000n + req, req, !!clip));
      else onClipMessage(data);
    };
    if (clip && channels[1] && channels[1] !== control) channels[1].onmessage = (ev) => { if (ev.data instanceof ArrayBuffer) onClipMessage(new Uint8Array(ev.data)); };
    pc.ondatachannel = (ev) => { ev.channel.onmessage = null; }; // host-opened channels are not used
    pc.ontrack = (ev) => {
      const stream = ev.streams && ev.streams[0] ? ev.streams[0] : new MediaStream([ev.track]);
      if (ev.track.kind === 'video') { video.srcObject = new MediaStream([ev.track]); video.play().catch(() => {}); }
      else if (ev.track.kind === 'audio') { audio.srcObject = stream; audio.play().catch(() => {}); }
    };
    pc.onicecandidate = (ev) => {
      if (!ev.candidate || !ev.candidate.candidate) return;
      const c = ev.candidate;
      sendWs({ t: 'candidate', candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex, usernameFragment: c.usernameFragment || undefined });
    };
    pc.onconnectionstatechange = () => {
      if (!pc) return;
      const s = pc.connectionState;
      if (s === 'connected' && !ready) setStatus(tr('uu.waitingHost'));
      if (s === 'failed') fatal(tr('uu.mediaFailed'));
      if (s === 'disconnected') setStatus(tr('uu.interrupted'));
    };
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

  function startHeartbeat() {
    stopHeartbeat();
    heartbeatTimer = setInterval(() => sendInput(heartbeat()), HEARTBEAT_MS);
  }
  function stopHeartbeat() { if (heartbeatTimer) clearInterval(heartbeatTimer); heartbeatTimer = null; }

  // ---- signaling ----
  const SIG_URL = wsUrl;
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
  const peerAlive = () => !disposed && pc && !['failed', 'closed'].includes(pc.connectionState);
  function openSignal(url) { ws = new WebSocket(url); ws.onmessage = onSignal; ws.onclose = onSignalClose; }
  function onSignalClose() {
    if (disposed) return;
    if (reattach(peerAlive, () => fatal(tr('uu.sessionClosed')))) return;
    if (!ready) fatal(tr('uu.sessionClosed'));
  }
  function onSignal(ev) {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'state':
        if (m.phase === 'closed') { if (!ready) fatal(m.message || tr('uu.sessionClosed')); }
        else if (!ready) setStatus({ joining: tr('uu.joining'), retrying: m.message || tr('uu.retrying'), signaling: tr('uu.signaling'), negotiating: tr('uu.negotiatingMedia'), answered: tr('uu.connectingMedia') }[m.phase] || '');
        break;
      case 'ice-config': startPeer(m).catch(() => fatal(tr('uu.rtcFailed'))); break;
      case 'answer': onAnswer(m.sdp).catch(() => fatal(tr('uu.answerRejected'))); break;
      case 'candidate': if (pc && typeof m.candidate === 'string') onCandidate(m).catch(() => {}); break;
      case 'resume': if (typeof m.token === 'string') resumeToken = m.token; break;
      case 'error': fatal(m.message || tr('uu.connFailed')); break;
      default: break;
    }
    if (m.t === 'state' && m.phase === 'resumed') sigRetry = 0;
  }
  openSignal(SIG_URL);

  // ---- DOM input ----
  const rectOf = () => {
    const r = video.getBoundingClientRect();
    const c = contentRect(r.width, r.height, video.videoWidth, video.videoHeight);
    return c ? { rect: c, left: r.left, top: r.top } : null;
  };
  const queueMove = (ev) => {
    const g = rectOf(); if (!g) return;
    pendingMove = motion(g.rect, ev.clientX - g.left, ev.clientY - g.top);
    if (!moveFrame) moveFrame = requestAnimationFrame(() => { moveFrame = 0; if (pendingMove) sendInput(pendingMove); pendingMove = null; });
  };
  const flushMove = (ev) => { const g = rectOf(); if (g) { const m = motion(g.rect, ev.clientX - g.left, ev.clientY - g.top); if (m) sendInput(m); } pendingMove = null; };
  const onPointerMove = (ev) => { if (input) queueMove(ev); };
  const onPointerDown = (ev) => {
    root.focus({ preventScroll: true });
    audio.play().catch(() => {});
    if (!input) return;
    ev.preventDefault();
    try { video.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
    flushMove(ev);
    const m = input.button(ev.button, true); if (m) sendInput(m);
  };
  const onPointerUp = (ev) => {
    if (!input) return;
    ev.preventDefault();
    flushMove(ev);
    const m = input.button(ev.button, false); if (m) sendInput(m);
  };
  const onWheel = (ev) => { if (!input) return; ev.preventDefault(); const m = wheel(ev.deltaX, ev.deltaY, ev.deltaMode); if (m) sendInput(m); };
  const onContext = (ev) => ev.preventDefault();
  const onKey = (down) => (ev) => {
    if (!input) return;
    ev.preventDefault(); ev.stopPropagation();
    if (down) flushPendingCopy();
    if (pasting) { heldKeys.push([down, ev]); return; }
    if (down && clip && clipHost && ev.code === 'KeyV' && (ev.ctrlKey || ev.metaKey) && !ev.repeat) {
      heldKeys.push([down, ev]);
      pasting = navigator.clipboard.readText().then(sendClip, () => {})
        .then(() => new Promise((r) => setTimeout(r, 150))) // let the host apply it before the keystroke
        .finally(() => { pasting = null; for (const [d, e] of heldKeys.splice(0)) keyNow(d, e); });
      return;
    }
    keyNow(down, ev);
  };
  const keyNow = (down, ev) => {
    if (ev.repeat && down) return; // input.rs ignores repeats of held keys
    if (down) { const r = input.unstick(ev.code); if (r) sendInput(r); }
    const m = input.key(ev.code, down); if (m) sendInput(m);
    // macOS: keys pressed with ⌘ never get a key-up, so release them when ⌘ itself goes up.
    if (!down && (ev.code === 'MetaLeft' || ev.code === 'MetaRight' || ev.key === 'Meta')) for (const x of input.releaseNonModifiers()) sendInput(x);
  };
  const onKeyDown = onKey(true); const onKeyUp = onKey(false);
  const releaseAll = () => { if (input) for (const m of input.releaseAll()) sendInput(m); };
  const onCad = () => { if (input) for (const m of input.ctrlAltDel()) sendInput(m); root.focus({ preventScroll: true }); };
  video.addEventListener('pointermove', onPointerMove);
  video.addEventListener('pointerdown', onPointerDown);
  video.addEventListener('pointerup', onPointerUp);
  // A lost mouse-up (capture cancelled, window switched) would leave the remote button held down.
  const releaseButtons = () => { if (input) for (const m of input.releaseButtons()) sendInput(m); };
  video.addEventListener('pointercancel', releaseButtons);
  video.addEventListener('lostpointercapture', releaseButtons);
  onVisibility = () => { if (document.hidden) releaseAll(); };
  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', onVisibility);
  // Stall watch: if no new frames arrive for 4 s, say so and ask the host for the video again.
  let lastFrames = -1, stalledFor = 0;
  stallTimer = setInterval(() => {
    if (!ready || document.hidden || !video.getVideoPlaybackQuality) return;
    const f = video.getVideoPlaybackQuality().totalVideoFrames;
    // A static screen also sends no frames, so stay quiet: just re-request the video once in a while.
    if (f === lastFrames) { stalledFor += 2; if (stalledFor === 6 || stalledFor % 60 === 0) sendBin(requestVideoTrack()); }
    else stalledFor = 0;
    lastFrames = f;
    if (video.paused && video.srcObject) video.play().catch(() => {});
  }, 2000);
  video.addEventListener('wheel', onWheel, { passive: false });
  video.addEventListener('contextmenu', onContext);
  root.addEventListener('keydown', onKeyDown);
  root.addEventListener('keyup', onKeyUp);
  root.addEventListener('blur', releaseAll);
  if (clip) { video.addEventListener('pointerdown', flushPendingCopy); window.addEventListener('focus', syncLocalQuietly); }
  cad.addEventListener('click', onCad);

  function cleanup(full) {
    clearInterval(sigPing); resumeToken = null;
    stopHeartbeat(); clearTimeout(echoTimer); clearInterval(stallTimer);
    window.removeEventListener('blur', releaseAll); window.removeEventListener('focus', syncLocalQuietly); if (onVisibility) document.removeEventListener('visibilitychange', onVisibility);
    if (moveFrame) cancelAnimationFrame(moveFrame); moveFrame = 0;
    if (input && ready) releaseAll();
    ready = false; cad.disabled = true;
    for (const dc of channels) { try { dc.onopen = dc.onmessage = dc.onclose = null; dc.close(); } catch { /* ignore */ } }
    channels = []; control = null;
    if (pc) { pc.ontrack = pc.onicecandidate = pc.onconnectionstatechange = pc.ondatachannel = null; try { pc.close(); } catch { /* ignore */ } pc = null; }
    if (ws) { ws.onmessage = ws.onclose = null; try { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'bye' })); ws.close(); } catch { /* ignore */ } ws = null; }
    for (const el of [video, audio]) { const s = el.srcObject; if (s) for (const t of s.getTracks()) t.stop(); el.srcObject = null; }
    earlyCandidates.length = 0;
    if (full) input = null;
  }

  return {
    ctrlAltDel() { if (!cad.disabled) onCad(); },
    focus() { root.focus(); },
    keyTarget: root, // the app's soft-keyboard bridge dispatches synthetic key events here
    // Same idea as UU's network panel: latency, frame rate, bitrate, P2P vs relay.
    async stats() {
      if (!pc) return null;
      const r = await pc.getStats();
      let pair = null, vid = null;
      r.forEach((x) => {
        if (x.type === 'candidate-pair' && x.nominated && x.state === 'succeeded') pair = x;
        if (x.type === 'inbound-rtp' && x.kind === 'video') vid = x;
      });
      const local = pair && r.get(pair.localCandidateId), remote = pair && r.get(pair.remoteCandidateId);
      const relayed = [local, remote].some((c) => c?.candidateType === 'relay');
      return {
        rttMs: pair?.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null,
        fps: vid?.framesPerSecond ?? null, bytes: vid?.bytesReceived ?? 0,
        width: video.videoWidth, height: video.videoHeight,
        route: local ? (viaServer ? tr('uu.routeServer') : relayed ? tr('uu.routeUu') : tr('uu.routeDirect')) : null,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cleanup(true);
      video.removeEventListener('pointermove', onPointerMove);
      video.removeEventListener('pointerdown', onPointerDown);
      video.removeEventListener('pointerup', onPointerUp);
      video.removeEventListener('wheel', onWheel);
      video.removeEventListener('contextmenu', onContext);
      root.removeEventListener('keydown', onKeyDown);
      root.removeEventListener('keyup', onKeyUp);
      root.removeEventListener('blur', releaseAll);
      cad.removeEventListener('click', onCad);
      root.remove();
    },
  };
}
