// Minimal Chrome DevTools Protocol client over one browser-level WebSocket, using flattened
// sessions (Target.attachToTarget {flatten:true}): every page/iframe/worker talks over the same
// socket, distinguished by `sessionId`.
//
//   const cdp = await CDP.connect('ws://127.0.0.1:9222/devtools/browser/…');
//   const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
//   const page = await cdp.attach(targetId);           // -> Session
//   await page.send('Page.enable');
//   page.on('Page.loadEventFired', () => …);
//   cdp.on('event', ({ method, params, sessionId }) => …);   // every event
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';

const TIMEOUT = 30_000;

class PipeTransport extends EventEmitter {
  constructor(w, r) {
    super(); this.w = w; let buf = '', closed = false;
    const end = () => { if (!closed) { closed = true; this.emit('close'); } };
    r.setEncoding('utf8');
    r.on('data', (d) => {
      buf += d;
      if (buf.length > (256 << 20)) { buf = ''; this.close(); return; }
      let i; while ((i = buf.indexOf('\0')) >= 0) { const msg = buf.slice(0, i); buf = buf.slice(i + 1); this.emit('message', msg); }
    });
    r.on('end', end); r.on('close', end); r.on('error', end); w.on('error', end);
  }
  send(data, cb) { this.w.write(data + '\0', cb); }
  close() { try { this.w.end(); } catch {} }
}

export class Session extends EventEmitter {
  constructor(cdp, sessionId, targetId) { super(); this.cdp = cdp; this.id = sessionId; this.targetId = targetId; this.closed = false; }
  send(method, params = {}, opts) { return this.closed ? Promise.reject(new Error('Tab closed')) : this.cdp.send(method, params, this.id, opts); }
}

export class CDP extends EventEmitter {
  static connect(url, { timeout = 15_000, headers } = {}) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { perMessageDeflate: false, maxPayload: 256 << 20, handshakeTimeout: timeout, headers });
      const fail = (e) => { ws.removeAllListeners(); try { ws.terminate(); } catch {} reject(e); };
      ws.once('error', fail);
      ws.once('unexpected-response', (req, res) => fail(new Error(`DevTools endpoint answered HTTP ${res.statusCode}`)));
      ws.once('open', () => { ws.removeListener('error', fail); resolve(new CDP(ws)); });
    });
  }

  /** CDP over Chromium's --remote-debugging-pipe: write to its fd 3, read from its fd 4 (NUL-separated JSON). */
  static fromPipe(toChrome, fromChrome) { return new CDP(new PipeTransport(toChrome, fromChrome)); }

  constructor(ws) {
    super();
    this.setMaxListeners(0);
    this.ws = ws; this.nextId = 1; this.pending = new Map(); this.sessions = new Map(); this.closed = false;
    ws.on('message', (data) => this._onMessage(data));
    ws.on('close', () => this._onClose());
    ws.on('error', () => {}); // 'close' follows
  }

  _onMessage(data) {
    let m; try { m = JSON.parse(data); } catch { return; }
    if (m.id !== undefined) {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id); clearTimeout(p.timer);
      if (m.error) p.reject(Object.assign(new Error(`${p.method}: ${m.error.message}${m.error.data ? ' (' + m.error.data + ')' : ''}`), { code: m.error.code }));
      else p.resolve(m.result || {});
      return;
    }
    if (!m.method) return;
    const { method, params = {}, sessionId } = m;
    if (method === 'Target.detachedFromTarget') this._dropSession(params.sessionId);
    const s = sessionId ? this.sessions.get(sessionId) : null;
    if (s) s.emit(method, params);
    else if (!sessionId) this.emit(method, params);
    this.emit('event', { method, params, sessionId });
  }

  _dropSession(id) {
    const s = this.sessions.get(id);
    if (!s) return;
    this.sessions.delete(id); s.closed = true;
    for (const [k, p] of this.pending) if (p.sessionId === id) { this.pending.delete(k); clearTimeout(p.timer); p.reject(new Error('Tab closed')); }
    s.emit('detached');
  }

  _onClose() {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Browser connection closed')); }
    this.pending.clear();
    for (const id of [...this.sessions.keys()]) this._dropSession(id);
    this.emit('disconnected');
  }

  send(method, params = {}, sessionId, { timeout = TIMEOUT } = {}) {
    if (this.closed) return Promise.reject(new Error('Browser connection closed'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} timed out`)); }, timeout);
      this.pending.set(id, { resolve, reject, timer, method, sessionId });
      this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }), (e) => {
        if (e && this.pending.has(id)) { this.pending.delete(id); clearTimeout(timer); reject(e); }
      });
    });
  }

  // Register a session we learned about from Target.attachedToTarget (auto-attach) or attach().
  session(sessionId, targetId) {
    let s = this.sessions.get(sessionId);
    if (!s) { s = new Session(this, sessionId, targetId); this.sessions.set(sessionId, s); }
    return s;
  }

  async attach(targetId) {
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    return this.session(sessionId, targetId);
  }

  // Wait for one event (optionally on a session, optionally matching a predicate).
  waitFor(method, { session, predicate, timeout = TIMEOUT } = {}) {
    const src = session || this;
    return new Promise((resolve, reject) => {
      const done = (fn, v) => { clearTimeout(t); src.off(method, on); src.off('detached', gone); this.off('disconnected', gone); fn(v); };
      const on = (p) => { if (!predicate || predicate(p)) done(resolve, p); };
      const gone = () => done(reject, new Error('Tab closed'));
      const t = setTimeout(() => done(reject, new Error(`Timed out waiting for ${method}`)), timeout);
      src.on(method, on); src.on('detached', gone); this.on('disconnected', gone);
    });
  }

  close() { try { this.ws.close(); } catch {} this._onClose(); }
}

// Resolve an http(s)://host:port DevTools address to its browser WebSocket URL; ws(s):// passes through.
export async function resolveEndpoint(url, { timeout = 10_000 } = {}) {
  const u = new URL(url);
  if (u.protocol === 'ws:' || u.protocol === 'wss:') return u.toString();
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('The DevTools URL must start with ws://, wss://, http:// or https://');
  const r = await fetch(new URL('/json/version', u), { signal: AbortSignal.timeout(timeout), redirect: 'error' });
  if (!r.ok) throw new Error(`DevTools endpoint answered HTTP ${r.status}`);
  const j = await r.json();
  if (!j.webSocketDebuggerUrl) throw new Error('The DevTools endpoint did not report a webSocketDebuggerUrl');
  return j.webSocketDebuggerUrl;
}
