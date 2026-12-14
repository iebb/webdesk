// Port of VallierDev/uu-remote-linux src/viewer/signal.rs + src/ws_transport.rs (GPL-3.0)
// Socket.IO v4 over Engine.IO v4 (WebSocket transport only) with the room token in X-NRD-AUTH.
// `control` is a binary event (451-<ack>) with one attachment; the host's answer may arrive as a
// binary event whose attachment is a gzip_sdp blob. Raw EIO4 attachments and the legacy SDK 0x04
// prefix are explicit alternatives (`legacyPrefix`).
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { UUError } from './api.js';

// ---- pure framing --------------------------------------------------------------------------

/** `451-<id>["control",header]` followed by one binary attachment. */
export function encodeControl(id, header) { return `451-${id}${JSON.stringify(['control', header])}`; }
export function encodeAttachment(appData, legacyPrefix) {
  const body = Buffer.from(appData);
  return legacyPrefix ? Buffer.concat([Buffer.from([4]), body]) : body;
}
export function encodeEvent(name, value) { return `42${JSON.stringify([name, value])}`; }

/**
 * Classify one text frame. Returns one of
 *  {type:'open', data} | {type:'connect'} | {type:'ping', pong} | {type:'ack', id, value}
 *  | {type:'event', value} | {type:'binary', count, ack:id|null, value} | {type:'closed'} | {type:'other'}.
 * Throws on malformed frames (signal.rs treats them as fatal).
 */
export function parseText(t) {
  if (t === '41' || t === '1') return { type: 'closed' };
  if (t.startsWith('40')) return { type: 'connect' };
  if (t.startsWith('0')) return { type: 'open', data: JSON.parse(t.slice(1)) };
  if (t.startsWith('2')) return { type: 'ping', pong: `3${t.slice(1)}` };
  if (t.startsWith('43')) {
    const begin = t.indexOf('[');
    if (begin < 0) throw new Error('Malformed signaling acknowledgement');
    const id = parseIntStrict(t.slice(2, begin), 'Malformed signaling acknowledgement id');
    return { type: 'ack', id, value: JSON.parse(t.slice(begin)) };
  }
  if (t.startsWith('42')) {
    const begin = t.indexOf('[');
    if (begin < 0) throw new Error('Malformed signaling event');
    return { type: 'event', value: JSON.parse(t.slice(begin)) };
  }
  if (t.startsWith('45') || t.startsWith('46')) {
    const dash = t.indexOf('-');
    if (dash < 0) throw new Error('Malformed binary signaling packet');
    const count = parseIntStrict(t.slice(2, dash), 'Malformed binary attachment count');
    if (count > 8) throw new Error('Too many signaling attachments');
    const begin = t.indexOf('[');
    if (begin < 0) throw new Error('Malformed binary signaling packet');
    const value = JSON.parse(t.slice(begin));
    const ack = t.startsWith('46') ? parseIntStrict(t.slice(dash + 1, begin), 'Malformed binary acknowledgement id') : null;
    return { type: 'binary', count, ack, value };
  }
  return { type: 'other' };
}

function parseIntStrict(s, msg) {
  if (!/^\d+$/.test(s)) throw new Error(msg);
  return Number(s);
}

/** Legacy SDK framing: a 0x04 byte before a gzip stream (0x1f…) is dropped. */
export function normalizeAttachment(buf) {
  const b = Buffer.from(buf);
  if (b.length > 2 && b[0] === 4 && b[1] === 0x1f) return b.subarray(1);
  return b;
}

/** Replace {_placeholder:true, num:N} with attachment N as base64 (so the gzip_sdp decoder applies). */
export function fillPlaceholders(v, attachments) {
  if (Array.isArray(v)) return v.map((x) => fillPlaceholders(x, attachments));
  if (v && typeof v === 'object') {
    if (v._placeholder === true) {
      const n = v.num;
      if (Number.isInteger(n) && n >= 0 && n < attachments.length) return attachments[n].toString('base64');
      return v;
    }
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = fillPlaceholders(x, attachments);
    return o;
  }
  return v;
}

/**
 * signal.rs control_ack: ["success", {...}] or ["fail", {code, msg}].
 * 900005 = multi_channel_denied (free account allows one remote session at a time).
 */
export function controlAck(value) {
  if (!Array.isArray(value)) throw new UUError('api', 'Invalid control acknowledgement', -1);
  if (value.length === 2 && value[0] === 'success' && value[1] && typeof value[1] === 'object' && !Array.isArray(value[1])) return value[1];
  if (value.length === 2 && value[0] === 'fail' && value[1] && Number.isInteger(value[1].code)) {
    const code = value[1].code;
    const err = new UUError('api', code === 900005
      ? 'This UU account already has another active remote session; free accounts allow only one at a time. Disconnect it or upgrade (900005)'
      : 'Control refused by signaling server', code);
    const m = value[1].msg;
    if (code !== 900005) {
      err.message = typeof m === 'string' && m && m.length <= 64 && /^[A-Za-z0-9_]+$/.test(m)
        ? `Control refused by signaling server (code ${code}, ${m})`
        : `Control refused by signaling server (code ${code})`;
      err.serverMsg = '';
    }
    throw err;
  }
  throw new UUError('api', 'Control refused or malformed acknowledgement', -1);
}

export function signalingUrl(base) { return `${String(base).replace(/\/+$/, '')}/socket.io/?transport=websocket&EIO=4`; }

// ---- transport -----------------------------------------------------------------------------

const MAX_ATTACHMENT = 4 * 1024 * 1024;

/**
 * Emits 'event' (Socket.IO event array, e.g. ["soac", {...}]) and 'close' (reason string).
 * Events that arrive while a control ack is outstanding are delivered normally (Rust queues them;
 * here listeners are attached before control() so nothing is lost).
 */
export class Signal extends EventEmitter {
  constructor(ws, legacyPrefix) {
    super();
    this.ws = ws; this.legacyPrefix = legacyPrefix; this.nextAck = 10; this.acks = new Map();
    this.binary = null; this.closed = false;
  }

  static async connect(urls, token, { timeoutMs = 12000, legacyPrefix = true, WebSocketImpl = WebSocket, log = () => {} } = {}) {
    for (const [i, url] of urls.entries()) {
      try {
        return await Signal.one(url, token, timeoutMs, legacyPrefix, WebSocketImpl);
      } catch (e) {
        log(`UU signaling endpoint ${i + 1}/${urls.length} failed: ${e && e.message ? e.message : 'error'}`);
      }
    }
    throw new UUError('transport', 'Signaling connection failed (details omitted)');
  }

  static one(url, token, timeoutMs, legacyPrefix, WebSocketImpl) {
    return new Promise((resolve, reject) => {
      let target;
      try {
        target = new URL(signalingUrl(url));
        if (!['ws:', 'wss:'].includes(target.protocol) || target.username || target.password) throw new Error();
      } catch { reject(new Error('Invalid signaling endpoint')); return; }
      const ws = new WebSocketImpl(target.href, {
        headers: { 'X-NRD-AUTH': token }, handshakeTimeout: timeoutMs, perMessageDeflate: false, followRedirects: false,
      });
      let opened = false; let done = false;
      const timer = setTimeout(() => fail('Signaling handshake timed out'), timeoutMs);
      const fail = (msg) => { if (done) return; done = true; clearTimeout(timer); try { ws.terminate(); } catch { /* ignore */ } reject(new Error(msg)); };
      ws.on('error', () => fail('WS connect failed'));
      ws.on('unexpected-response', (_req, res) => fail(`WS upgrade refused: http_status=${res && res.statusCode}`));
      ws.on('close', () => fail('Signaling handshake failed'));
      const onMessage = (data, isBinary) => {
        if (done) return;
        if (isBinary) { fail('Signaling handshake failed'); return; }
        const t = data.toString('utf8');
        let p;
        try { p = parseText(t); } catch { fail('Signaling handshake failed'); return; }
        if (p.type === 'open' && !opened) { opened = true; ws.send('40'); return; }
        if (p.type === 'connect' && opened) {
          done = true; clearTimeout(timer); ws.off('message', onMessage); ws.removeAllListeners('close'); ws.removeAllListeners('error');
          const s = new Signal(ws, legacyPrefix); s.attach(); resolve(s); return;
        }
        if (p.type === 'ping') { ws.send(p.pong); return; }
        fail('Signaling handshake failed');
      };
      ws.on('message', onMessage);
    });
  }

  attach() {
    this.ws.on('message', (data, isBinary) => {
      try { this.onFrame(data, isBinary); } catch (e) { this.close(e && e.message ? e.message : 'Signaling protocol error'); }
    });
    this.ws.on('close', () => this.finish('Signaling disconnected'));
    this.ws.on('error', () => this.finish('Signaling disconnected'));
  }

  onFrame(data, isBinary) {
    if (this.binary) {
      if (!isBinary) {
        const t = data.toString('utf8');
        if (t.startsWith('2')) this.send(`3${t.slice(1)}`);
        return; // signal.rs ignores other frames while collecting attachments
      }
      const b = normalizeAttachment(data);
      if (b.length > MAX_ATTACHMENT) throw new Error('Signaling attachment too large');
      this.binary.attachments.push(b);
      if (this.binary.attachments.length >= this.binary.count) {
        const { value, ack, attachments } = this.binary; this.binary = null;
        this.deliver(ack, fillPlaceholders(value, attachments));
      }
      return;
    }
    if (isBinary) return; // stray binary frame: ignored
    const p = parseText(data.toString('utf8'));
    switch (p.type) {
      case 'ping': this.send(p.pong); break;
      case 'ack': this.deliver(p.id, p.value); break;
      case 'event': this.deliver(null, p.value); break;
      case 'binary':
        if (p.count === 0) this.deliver(p.ack, p.value);
        else this.binary = { count: p.count, ack: p.ack, value: p.value, attachments: [] };
        break;
      case 'closed': this.close('Signaling room closed'); break;
      default: break;
    }
  }

  deliver(ack, value) {
    if (ack != null) {
      const pending = this.acks.get(ack);
      if (pending) { this.acks.delete(ack); pending(value); }
      return;
    }
    this.emit('event', value);
  }

  send(frame) {
    if (this.closed || this.ws.readyState !== 1) throw new UUError('transport', 'Signaling send failed');
    this.ws.send(frame);
  }

  /** Sends `control` (header JSON + binary app_data) and resolves with the success payload. */
  control(header, appData, timeoutMs = 12000) {
    const id = ++this.nextAck;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.acks.delete(id); reject(new UUError('transport', 'Control acknowledgement timed out')); }, timeoutMs);
      this.acks.set(id, (value) => {
        clearTimeout(timer);
        try { resolve(controlAck(value)); } catch (e) { reject(e); }
      });
      this.once('close', () => { clearTimeout(timer); if (this.acks.delete(id)) reject(new UUError('transport', 'Signaling disconnected')); });
      try {
        this.send(encodeControl(id, header));
        this.send(encodeAttachment(appData, this.legacyPrefix));
      } catch (e) { clearTimeout(timer); this.acks.delete(id); reject(e); }
    });
  }

  soac(value) { this.send(encodeEvent('soac', value)); }

  finish(reason) {
    if (this.closed) return;
    this.closed = true;
    this.emit('close', reason);
  }

  close(reason = 'closed') {
    const was = this.closed;
    this.finish(reason);
    if (!was || this.ws.readyState <= 1) { try { this.ws.close(); } catch { /* ignore */ } }
  }
}
