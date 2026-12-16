// Browser plugin: a headless Chromium per connection that people watch and drive live, and that
// AI agents control through webdesk's MCP tools, in the same tab, so the user can watch the agent work.
//
// One upstream = one browser profile. mode 'local' spawns Chromium on the gateway (through
// browser-run.sh, as its own sandbox user via sudo in the container, DevTools over a pipe); mode 'cdp'
// connects to an existing DevTools endpoint (browserless, a remote Chrome). One browser per
// upstream, reused by every viewer and tool call, shut down after 15 minutes without either.
//
// Security: every request the page makes (all tabs, iframes, workers) passes Fetch interception:
// the gateway's own origin is always refused, private/loopback/metadata addresses unless "Allow
// private network" is on. Agents' main-frame navigations also honour the domain allowlist.
//
// Browser <-> gateway on /ws/session/<upstream>/browser
//   gateway -> browser: binary = one JPEG screencast frame
//     JSON {t:'state', url, title, loading, canGoBack, canGoForward, tabs:[{id,title,url,active}]}
//          {t:'blocked', message} | {t:'notice', text} | {t:'agent', text} | {t:'clipboard', text} | {t:'error', message}
//   browser -> gateway JSON:
//     {t:'mouse', type: mouseMoved|mousePressed|mouseReleased|mouseWheel, x, y (0..1 of the frame), button, buttons, clickCount, modifiers, dx, dy}
//     {t:'key', type: keyDown|keyUp, key, code, keyCode, text, modifiers, location, repeat}
//     {t:'text', text}  (typed/IME/pasted text → Input.insertText)    {t:'resize', w, h} (CSS px)
//     {t:'nav', op: back|forward|reload|stop|go, url}   {t:'tab', id}   {t:'copy'}
import * as addons from '../../server/addons.js';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';
import dns from 'node:dns';
import { fileURLToPath } from 'node:url';
import { CDP, resolveEndpoint } from './cdp.js';
import * as sandbox from '../../server/sandbox.js';
import { checkUrl, netVerdict, parseAllowlist, hostAllowed, normalizeInput, resolvesPrivate, isPrivateHost } from './policy.js';
import { collectSnapshot, locate, selectionText } from './snapshot.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNNER = process.env.WEBDESK_BROWSER_RUNNER || path.join(HERE, 'browser-run.sh');
const ROOT = process.env.WEBDESK_WS_ROOT || process.env.WEBREMOTE_DATA_DIR || path.join(HERE, '..', '..', 'data');
const NO_SANDBOX = process.env.WEBDESK_BROWSER_NO_SANDBOX === '1';
const IDLE_MS = Number(process.env.WEBDESK_BROWSER_IDLE_MS) || 15 * 60_000;
const SELF_PORT = process.env.WEBREMOTE_PORT || '8443';
const SELF_ORIGINS = new Set();
try { if (process.env.WEBREMOTE_PUBLIC_URL) SELF_ORIGINS.add(new URL(process.env.WEBREMOTE_PUBLIC_URL).origin); } catch {}
const PNG_MAX = 1 << 20;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
let settings = () => ({ adminsOnlyLocal: false, maxLocal: 4 });

const browsers = new Map(); // upstream id -> Browser

function opts(cfg) {
  return {
    allowPrivate: !!cfg.allowPrivate, allowlist: parseAllowlist(cfg.allowlist),
    self: { origins: [...SELF_ORIGINS], port: SELF_PORT },
  };
}

// Keys for browser_press and the viewer.
const KEYS = { Enter: [13, 'Enter', '\r'], Tab: [9, 'Tab'], Escape: [27, 'Escape'], Backspace: [8, 'Backspace'], Delete: [46, 'Delete'],
  ArrowUp: [38, 'ArrowUp'], ArrowDown: [40, 'ArrowDown'], ArrowLeft: [37, 'ArrowLeft'], ArrowRight: [39, 'ArrowRight'],
  Home: [36, 'Home'], End: [35, 'End'], PageUp: [33, 'PageUp'], PageDown: [34, 'PageDown'], Space: [32, 'Space', ' '], Insert: [45, 'Insert'] };
for (let i = 1; i <= 12; i++) KEYS['F' + i] = [111 + i, 'F' + i];
const MODS = { alt: 1, control: 2, ctrl: 2, meta: 4, cmd: 4, command: 4, shift: 8 };
const ALIASES = { esc: 'Escape', return: 'Enter', del: 'Delete', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', space: 'Space', pgup: 'PageUp', pgdn: 'PageDown' };
const MAC_COMMANDS = { a: 'selectAll', z: 'undo', y: 'redo', x: 'cut', c: 'copy', v: 'paste' };

export function parseKey(spec) {
  const parts = String(spec || '').split('+').map((x) => x.trim()).filter(Boolean);
  if (!parts.length) throw new Error('key is empty');
  let modifiers = 0;
  for (const m of parts.slice(0, -1)) { const v = MODS[m.toLowerCase()]; if (!v) throw new Error(`Unknown modifier "${m}"`); modifiers |= v; }
  let k = parts[parts.length - 1];
  k = ALIASES[k.toLowerCase()] || Object.keys(KEYS).find((x) => x.toLowerCase() === k.toLowerCase()) || k;
  if (KEYS[k]) { const [keyCode, code, text] = KEYS[k]; return { key: k === 'Space' ? ' ' : k, code, keyCode, text: modifiers & 7 ? undefined : text, modifiers }; }
  if ([...k].length !== 1) throw new Error(`Unknown key "${k}". Use a single character or a name like Enter, Tab, Escape, ArrowDown, PageDown, F5, Control+A.`);
  const up = k.toUpperCase();
  const code = /[a-z]/i.test(k) ? 'Key' + up : /\d/.test(k) ? 'Digit' + k : '';
  const key = modifiers & 8 && /[a-z]/.test(k) ? up : k;
  return { key, code, keyCode: /[a-z0-9]/i.test(k) ? up.charCodeAt(0) : 0, text: modifiers & 7 ? undefined : key, modifiers };
}

class Browser {
  constructor(id, cfg, secrets) {
    this.id = id; this.cfg = cfg; this.mode = cfg.mode === 'cdp' ? 'cdp' : 'local';
    this.sig = sigOf(cfg, secrets); this.secrets = secrets;
    this.tabs = new Map(); this.active = null; this.castTab = null; this.viewers = new Set();
    this.viewport = sizeOf(cfg); this.lastUsed = Date.now(); this.lastActor = 'user';
    this.lock = Promise.resolve(); this.dead = false; this.lastFrame = null; this.meta = null;
    this.dialogs = []; this.subTargets = new Set();
  }

  log(...a) { console.log(`[browser:${this.id}]`, ...a); }

  async start() {
    if (this.mode !== 'cdp' && !addons.installed('chromium')) {
      this.broadcast({ t: 'notice', message: `Downloading ${addons.CATALOG.chromium.label} (${addons.CATALOG.chromium.size}, first use only)…` });
      await addons.ensure('chromium');
    }
    this.cdp = this.mode === 'cdp' ? await CDP.connect(await this.remoteUrl()) : await this.spawnLocal();
    this.cdp.on('disconnected', () => this.close('The browser connection closed.'));
    this.cdp.on('event', (e) => this.onEvent(e));
    const ver = await this.cdp.send('Browser.getVersion');
    this.isMac = /Macintosh/.test(ver.userAgent || '');
    await this.cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
    await this.cdp.send('Target.setDiscoverTargets', { discover: true });
    await this.cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    // Pages that already existed (the initial about:blank, or a remote browser's tabs).
    const { targetInfos } = await this.cdp.send('Target.getTargets');
    for (const ti of targetInfos.filter((t) => t.type === 'page' && !this.tabs.has(t.targetId))) {
      try { const s = await this.cdp.attach(ti.targetId); if (!this.tabs.has(ti.targetId)) await this.setupPage(s, ti); } catch {}
    }
    if (!this.active) await this.newTab();
    const start = String(this.cfg.startUrl || '').trim();
    if (start && /^(about:blank)?$/.test(this.active.url || '')) {
      try { await this.navigate(this.active, checkUrl(normalizeInput(start), opts(this.cfg))); } catch (e) { this.log('start URL:', e.message); this.broadcast({ t: 'blocked', message: 'Start page: ' + e.message }); }
    }
    this.log(`ready (${this.mode}${this.child ? ', pid ' + this.child.pid : ''})`);
  }

  async remoteUrl() {
    const url = String(this.secrets.cdpUrl || '').trim();
    if (!url) throw new Error('This browser has no DevTools URL. Edit the connection and paste a ws://…/devtools/browser/… or browserless URL.');
    // Never the gateway's own host (loopback, link-local/metadata): that is where other users' processes live.
    let host; try { host = new URL(url).hostname.replace(/^\[|\]$/g, ''); } catch { throw new Error('The DevTools URL is not a valid URL.'); }
    if (process.env.WEBDESK_BROWSER_ALLOW_LOCAL_CDP !== '1') {
      const addrs = net.isIP(host) ? [host] : /^localhost$|\.localhost$/i.test(host) ? ['127.0.0.1'] : (await dns.promises.lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
      if (addrs.some((a) => /^(127\.|0\.|169\.254\.)/.test(a) || /^(::1?|::ffff:(127|0|169\.254)\.|fe[89ab])/i.test(a))) throw new Error('The DevTools URL must not point at this server or a link-local address.');
    }
    return resolveEndpoint(url);
  }

  spawnLocal() {
    const id = this.id.replace(/[^A-Za-z0-9_-]/g, '');
    const args = ['start', id, String(this.viewport.w), String(this.viewport.h), ...(NO_SANDBOX ? ['nosandbox'] : [])];
    const chrome = process.env.WEBDESK_CHROME || addons.binPath('chromium');
    const env = { PATH: addons.pathWith(), LANG: process.env.LANG || 'C.UTF-8', WEBDESK_WS_ROOT: ROOT, ...(chrome ? { WEBDESK_CHROME: chrome } : {}) };
    if (!sandbox.enabled()) fs.mkdirSync(path.join(ROOT, 'browsers'), { recursive: true, mode: 0o700 });
    // DevTools runs over a pipe (fds 3 and 4), never a TCP port another process on this host could reach.
    const stdio = ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'];
    const child = sandbox.enabled()
      ? spawn('sudo', ['-n', '-C', '5', '-u', sandbox.userFor('br', id), RUNNER, ...args], { env, stdio })
      : spawn('sh', [RUNNER, ...args], { env, stdio });
    this.child = child;
    const cdp = CDP.fromPipe(child.stdio[3], child.stdio[4]);
    return new Promise((resolve, reject) => {
      let buf = '', done = false;
      const fin = (e, v) => { if (done) return; done = true; clearTimeout(t); e ? reject(e) : resolve(v); };
      const t = setTimeout(() => { fin(new Error('Chromium did not start within 30 seconds.')); try { child.kill('SIGKILL'); } catch {} }, 30_000);
      child.stderr.on('data', (d) => { buf = (buf + d).slice(-8192); }); // keep draining
      child.on('error', (e) => fin(new Error('Could not start Chromium: ' + e.message)));
      child.on('exit', (code) => {
        const last = buf.split('\n').map((l) => l.trim()).filter(Boolean).slice(-3).join(' ').slice(0, 400);
        fin(new Error(code === 127 || /not installed/.test(last) ? 'Chromium is not installed on this server.' : `Chromium exited (${code}). ${last}`));
        this.child = null; this.close('The browser process exited.');
      });
      cdp.send('Browser.getVersion', {}, undefined, { timeout: 29_000 }).then(() => fin(null, cdp), (e) => fin(e));
    });
  }

  // ---------------- targets ----------------
  onEvent({ method, params, sessionId }) {
    if (method === 'Target.attachedToTarget') return this.onAttached(params);
    if (sessionId) return;
    if (method === 'Target.targetInfoChanged') {
      const tab = this.tabs.get(params.targetInfo.targetId);
      if (tab) { tab.url = params.targetInfo.url; tab.title = params.targetInfo.title; this.pushState(); }
    } else if (method === 'Target.targetDestroyed') {
      if (this.tabs.has(params.targetId)) this.dropTab(params.targetId);
      this.subTargets.delete(params.targetId);
    } else if (method === 'Target.detachedFromTarget') {
      // Only our own session going away counts (duplicate auto-attach sessions are detached on purpose).
      const tab = [...this.tabs.values()].find((t) => t.session.id === params.sessionId);
      if (tab) this.dropTab(tab.targetId);
    }
  }

  async onAttached({ sessionId, targetInfo: ti, waitingForDebugger }) {
    const s = this.cdp.session(sessionId, ti.targetId);
    const resume = () => { if (waitingForDebugger) s.send('Runtime.runIfWaitingForDebugger').catch(() => {}); };
    const dup = ti.type === 'page' ? this.tabs.has(ti.targetId) : this.subTargets.has(ti.targetId);
    if (dup) { resume(); this.cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {}); return; }
    try {
      if (ti.type === 'page') await this.setupPage(s, ti);
      else if (/^(iframe|worker|shared_worker|service_worker)$/.test(ti.type)) {
        this.subTargets.add(ti.targetId);
        await Promise.all([this.guard(s, null), ti.type === 'iframe' ? s.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }) : null]);
      }
    } catch (e) { if (!s.closed) this.log('attach', ti.type, e.message); }
    resume();
  }

  async setupPage(s, ti) {
    const tab = { targetId: ti.targetId, session: s, url: ti.url, title: ti.title, opener: ti.openerId, loading: false };
    this.tabs.set(ti.targetId, tab);
    // A popup opened by the visible tab takes over the view, as in a real browser.
    const takeOver = !this.active || (ti.openerId && ti.openerId === this.active.targetId);
    if (!this.active) this.active = tab; // claim it now so start() doesn't open a second tab
    s.on('Page.frameStartedLoading', (p) => { if (p.frameId === tab.targetId) { tab.loading = true; this.pushState(); } });
    s.on('Page.frameStoppedLoading', (p) => { if (p.frameId === tab.targetId) { tab.loading = false; this.pushState(); } });
    s.on('Page.frameNavigated', (p) => { if (!p.frame.parentId) { tab.url = p.frame.url; this.pushState(); } });
    s.on('Page.screencastFrame', (p) => this.onFrame(tab, p));
    s.on('Page.javascriptDialogOpening', (p) => {
      // Headless pages freeze on dialogs; answer them and tell whoever is watching.
      s.send('Page.handleJavaScriptDialog', { accept: true, promptText: p.defaultPrompt || '' }).catch(() => {});
      const text = `Page ${p.type}: ${String(p.message).slice(0, 300)}`;
      this.dialogs.push(text); if (this.dialogs.length > 5) this.dialogs.shift();
      this.broadcast({ t: 'notice', text });
    });
    await Promise.all([
      this.guard(s, tab), s.send('Page.enable'), this.applyMetrics(tab),
      s.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {}),
      s.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }).catch(() => {}),
    ]);
    if (takeOver && this.tabs.has(tab.targetId)) await this.activate(tab, true);
    this.emitTab?.(ti.targetId);
    this.pushState();
    return tab;
  }

  dropTab(id) {
    const tab = this.tabs.get(id);
    this.tabs.delete(id);
    if (this.castTab === tab) this.castTab = null;
    if (this.active === tab) {
      this.active = null;
      const next = this.tabs.get(tab.opener) || [...this.tabs.values()].pop();
      if (next) this.activate(next).catch(() => {});
      else if (!this.dead) this.newTab().catch(() => {});
    }
    this.pushState();
  }

  async newTab() {
    const { targetId } = await this.cdp.send('Target.createTarget', { url: 'about:blank' });
    return this.waitTab(targetId);
  }
  waitTab(targetId) {
    if (this.tabs.has(targetId)) return Promise.resolve(this.tabs.get(targetId));
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { cleanup(); reject(new Error('The new tab did not open.')); }, 10_000);
      const prev = this.emitTab;
      const cleanup = () => { clearTimeout(t); this.emitTab = prev; };
      this.emitTab = (id) => { prev?.(id); if (id === targetId) { cleanup(); resolve(this.tabs.get(id)); } };
    });
  }

  async activate(tab, force) {
    if (this.active === tab && !force) return;
    this.active = tab;
    tab.session.send('Page.bringToFront').catch(() => {});
    if (this.viewers.size) await this.startCast();
    this.pushState();
  }

  // ---------------- network policy ----------------
  async guard(s, tab) {
    s.on('Fetch.requestPaused', async (p) => {
      let why = '';
      try {
        const u = new URL(p.request.url);
        if (/^(file|chrome|chrome-untrusted|devtools|view-source):$/.test(u.protocol)) why = `${u.protocol} URLs are blocked.`;
        else if (u.protocol === 'http:' || u.protocol === 'https:') {
          const o = opts(this.cfg);
          why = netVerdict(u, o);
          if (!why && !o.allowPrivate && await resolvesPrivate(u.hostname)) why = `${u.hostname} resolves to a private address. Turn on "Allow private network" to open it.`;
          if (!why && tab && p.resourceType === 'Document' && p.frameId === tab.targetId && this.lastActor === 'agent' && !hostAllowed(u.hostname, o.allowlist))
            why = `Agents may only open these domains: ${o.allowlist.join(', ')}.`;
        }
      } catch { why = 'Invalid URL.'; }
      if (!why) return s.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
      s.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }).catch(() => {});
      if (p.resourceType === 'Document') { this.lastBlocked = why; this.broadcast({ t: 'blocked', message: why }); }
    });
    await s.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }).catch((e) => { if (tab) throw e; });
  }

  // ---------------- screencast & viewers ----------------
  metrics() { return { width: this.viewport.w, height: this.viewport.h, deviceScaleFactor: 1, mobile: false }; }
  applyMetrics(tab) { return tab.session.send('Emulation.setDeviceMetricsOverride', this.metrics()).catch(() => {}); }
  async setViewport(w, h) {
    const v = { w: clamp(w, 200, 3840, 1280), h: clamp(h, 200, 2400, 800) };
    if (v.w === this.viewport.w && v.h === this.viewport.h) return;
    this.viewport = v;
    await Promise.all([...this.tabs.values()].map((t) => this.applyMetrics(t)));
  }

  async startCast() {
    const tab = this.active;
    if (!tab || this.castTab === tab) return;
    await this.stopCast();
    this.castTab = tab; this.lastFrame = null;
    await tab.session.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: 3840, maxHeight: 2400, everyNthFrame: 1 }).catch(() => {});
  }
  async stopCast() {
    const t = this.castTab; this.castTab = null;
    if (t) await t.session.send('Page.stopScreencast').catch(() => {});
  }
  onFrame(tab, p) {
    const ack = () => tab.session.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {});
    if (tab !== this.castTab) return ack();
    this.meta = p.metadata;
    const buf = Buffer.from(p.data, 'base64');
    this.lastFrame = buf; this.frames = (this.frames || 0) + 1;
    for (const ws of this.viewers) if (ws.readyState === 1 && ws.bufferedAmount < 4 << 20) ws.send(buf, { binary: true });
    // Flow control: Chrome sends the next frame after the ack, so ack only when the viewers keep up.
    const t0 = Date.now();
    const tryAck = () => ([...this.viewers].every((w) => w.bufferedAmount < 512 << 10) || Date.now() - t0 > 3000 ? ack() : setTimeout(tryAck, 30));
    tryAck();
  }
  broadcast(o) { const s = JSON.stringify(o); for (const ws of this.viewers) if (ws.readyState === 1) ws.send(s); }

  pushState() {
    if (!this.viewers.size || this.stateTimer) return;
    this.stateTimer = setTimeout(async () => {
      this.stateTimer = null;
      const tab = this.active;
      if (!tab) return;
      let canGoBack = false, canGoForward = false;
      try { const h = await tab.session.send('Page.getNavigationHistory'); canGoBack = h.currentIndex > 0; canGoForward = h.currentIndex < h.entries.length - 1; } catch {}
      this.broadcast({ t: 'state', url: tab.url, title: tab.title, loading: tab.loading, canGoBack, canGoForward,
        tabs: [...this.tabs.values()].map((t) => ({ id: t.targetId, title: t.title || t.url, url: t.url, active: t === tab })) });
    }, 120);
  }

  async addViewer(ws, ctx, query) {
    this.viewers.add(ws); this.touch();
    const w = Number(query.get('w')), h = Number(query.get('h'));
    if (w && h) await this.setViewport(w, h);
    ws.on('close', () => {
      this.viewers.delete(ws); this.touch();
      if (!this.viewers.size) { this.stopCast(); this.setViewport(...Object.values(sizeOf(this.cfg))).catch(() => {}); }
    });
    ws.on('message', (d, bin) => {
      if (bin) return;
      let m; try { m = JSON.parse(d); } catch { return; }
      this.touch();
      this.fromViewer(ws, ctx, m).catch((e) => this.broadcast({ t: 'notice', text: e.message }));
    });
    if (this.castTab === this.active && this.lastFrame) ws.send(this.lastFrame, { binary: true });
    await this.startCast();
    this.pushState();
  }

  async fromViewer(ws, ctx, m) {
    const tab = this.active;
    if (!tab) return;
    const s = tab.session;
    // Deliberate input hands control back to the person (the agent allowlist stops applying).
    if (m.t === 'key' || m.t === 'text' || m.t === 'nav' || m.type === 'mousePressed') this.lastActor = 'user';
    if (m.t === 'mouse') {
      if (!/^(mouseMoved|mousePressed|mouseReleased|mouseWheel)$/.test(m.type)) return;
      const W = this.meta?.deviceWidth || this.viewport.w, H = this.meta?.deviceHeight || this.viewport.h;
      const x = clamp(Number(m.x) * W, 0, W, 0), y = clamp(Number(m.y) * H, 0, H, 0);
      const ev = { type: m.type, x, y, modifiers: m.modifiers & 15, button: ['left', 'middle', 'right', 'back', 'forward'].includes(m.button) ? m.button : 'none', buttons: m.buttons | 0, clickCount: clamp(m.clickCount, 0, 3, 0) };
      if (m.type === 'mouseWheel') Object.assign(ev, { deltaX: clamp(m.dx, -5000, 5000, 0), deltaY: clamp(m.dy, -5000, 5000, 0), button: 'none' });
      return s.send('Input.dispatchMouseEvent', ev);
    }
    if (m.t === 'key') {
      if (m.type !== 'keyDown' && m.type !== 'keyUp') return;
      let mods = m.modifiers & 15;
      const key = String(m.key || '').slice(0, 32);
      // A Mac user's Cmd shortcuts → Ctrl on a Linux/Windows browser.
      if (!this.isMac && mods & 4 && !(mods & 2)) mods = (mods & ~4) | 2;
      if (key === 'Meta' && !this.isMac) return;
      const text = m.type === 'keyDown' && typeof m.text === 'string' && !(mods & 6) ? m.text.slice(0, 8) : undefined;
      const ev = { type: text ? 'keyDown' : m.type === 'keyDown' ? 'rawKeyDown' : 'keyUp', key, code: String(m.code || '').slice(0, 32), windowsVirtualKeyCode: m.keyCode | 0, nativeVirtualKeyCode: m.keyCode | 0, modifiers: mods, location: m.location | 0, autoRepeat: !!m.repeat, ...(text ? { text, unmodifiedText: text } : {}) };
      if (this.isMac && mods & 4 && m.type === 'keyDown' && MAC_COMMANDS[key.toLowerCase()]) ev.commands = [mods & 8 && key.toLowerCase() === 'z' ? 'redo' : MAC_COMMANDS[key.toLowerCase()]];
      return s.send('Input.dispatchKeyEvent', ev);
    }
    if (m.t === 'text') return s.send('Input.insertText', { text: String(m.text || '').slice(0, 10_000) });
    if (m.t === 'resize') return this.setViewport(m.w, m.h);
    if (m.t === 'tab') { const t = this.tabs.get(String(m.id)); if (t) await this.activate(t); return; }
    if (m.t === 'copy') {
      if (ctx.session.publicMode) return;
      const text = await this.evalIn(tab, `(${selectionText})()`).catch(() => '');
      if (text && ws.readyState === 1) ws.send(JSON.stringify({ t: 'clipboard', text: String(text).slice(0, 1 << 20) }));
      return;
    }
    if (m.t === 'nav') {
      if (m.op === 'reload') return s.send('Page.reload');
      if (m.op === 'stop') return s.send('Page.stopLoading');
      if (m.op === 'back' || m.op === 'forward') return this.history(tab, m.op === 'back' ? -1 : 1);
      if (m.op === 'go') {
        let url;
        try { url = checkUrl(normalizeInput(m.url), { ...opts(this.cfg), allowBlank: true }); if (!opts(this.cfg).allowPrivate && await resolvesPrivate(new URL(url).hostname)) throw new Error(`${new URL(url).hostname} resolves to a private address. Turn on "Allow private network" to open it.`); }
        catch (e) { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'blocked', message: e.message })); return this.pushState(); }
        return this.navigate(tab, url, { wait: false });
      }
    }
  }

  async history(tab, delta) {
    const h = await tab.session.send('Page.getNavigationHistory');
    const e = h.entries[h.currentIndex + delta];
    if (e) await tab.session.send('Page.navigateToHistoryEntry', { entryId: e.id });
  }

  touch() { this.lastUsed = Date.now(); }

  // ---------------- page helpers (agents) ----------------
  run(fn) { const p = this.lock.then(fn, fn); this.lock = p.catch(() => {}); return p; }

  async evalIn(tab, expression, { timeout = 15_000 } = {}) {
    const r = await tab.session.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }, { timeout });
    if (r.exceptionDetails) throw new Error('Page script error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'unknown').split('\n')[0].slice(0, 300));
    return r.result?.value;
  }

  async navigate(tab, url, { wait = true } = {}) {
    this.lastBlocked = '';
    const r = await tab.session.send('Page.navigate', { url });
    if (r.errorText) throw new Error(r.errorText === 'net::ERR_BLOCKED_BY_CLIENT' && this.lastBlocked ? this.lastBlocked : `Could not open ${url}: ${r.errorText}`);
    if (wait) await this.settle(tab, 15_000);
  }

  // Let a click/keypress start its navigation, then wait (bounded) for loading to stop.
  async settle(tab, max = 8_000) {
    await sleep(250);
    const t0 = Date.now();
    while (tab.loading && Date.now() - t0 < max && !tab.session.closed) await sleep(100);
  }

  async mouseClick(tab, x, y) {
    const s = tab.session, b = { x, y, button: 'left', clickCount: 1 };
    await s.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await s.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...b, buttons: 1 });
    await s.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...b, buttons: 0 });
  }

  async pressKey(tab, spec) {
    const k = parseKey(spec);
    if (!this.isMac && k.modifiers & 4 && !(k.modifiers & 2)) k.modifiers = (k.modifiers & ~4) | 2;
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode, modifiers: k.modifiers };
    const down = k.text ? { type: 'keyDown', ...base, text: k.text, unmodifiedText: k.text } : { type: 'rawKeyDown', ...base };
    if (this.isMac && k.modifiers & 4 && MAC_COMMANDS[k.key.toLowerCase()]) down.commands = [MAC_COMMANDS[k.key.toLowerCase()]];
    await tab.session.send('Input.dispatchKeyEvent', down);
    await tab.session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    return k;
  }

  async locate(tab, a, focus) {
    if (a.ref == null && !a.selector) throw new Error('Give a ref (from browser_snapshot) or a CSS selector.');
    const r = await this.evalIn(tab, `(${locate})(${JSON.stringify(a.ref ?? null)}, ${JSON.stringify(String(a.selector || ''))}, ${JSON.stringify(focus || '')})`);
    if (!r || r.error) throw new Error(r?.error || 'Element not found.');
    return r;
  }

  async screenshot(tab) {
    let scale = 1, out;
    for (let i = 0; i < 4; i++) {
      const p = scale === 1 ? { format: 'png' } : { format: 'png', clip: { x: 0, y: 0, width: this.viewport.w, height: this.viewport.h, scale } };
      out = await tab.session.send('Page.captureScreenshot', p);
      const bytes = Math.floor(out.data.length * 3 / 4);
      if (bytes <= PNG_MAX) return { data: out.data, bytes, scale };
      scale *= Math.max(0.3, Math.sqrt(PNG_MAX / bytes) * 0.9);
    }
    throw new Error('The screenshot stayed over 1 MB even when scaled down.');
  }

  async close(reason = 'The browser was closed.') {
    if (this.dead) return;
    this.dead = true;
    if (browsers.get(this.id) === this) browsers.delete(this.id);
    clearTimeout(this.stateTimer);
    for (const ws of this.viewers) { try { ws.send(JSON.stringify({ t: 'error', message: reason })); ws.close(1000); } catch {} }
    this.viewers.clear();
    const child = this.child;
    if (this.cdp && !this.cdp.closed) {
      if (child) await this.cdp.send('Browser.close', {}, undefined, { timeout: 3000 }).catch(() => {});
      this.cdp.close();
    }
    if (child) {
      const id = this.id.replace(/[^A-Za-z0-9_-]/g, '');
      const stop = () => sandbox.enabled() ? spawn('sudo', ['-n', '-u', sandbox.userFor('br', id), RUNNER, 'stop', id], { stdio: 'ignore' }).on('error', () => {}) : child.kill('SIGTERM');
      const t1 = setTimeout(() => { try { stop(); } catch {} }, 3000);
      const t2 = setTimeout(() => { try { sandbox.enabled() ? stop() : child.kill('SIGKILL'); } catch {} }, 8000);
      child.once('exit', () => { clearTimeout(t1); clearTimeout(t2); });
    }
    this.log('closed:', reason);
  }
}

const sizeOf = (cfg) => ({ w: clamp(cfg.width, 200, 3840, 1280), h: clamp(cfg.height, 200, 2400, 800) });
const sigOf = (cfg, sec) => JSON.stringify([cfg.mode === 'cdp' ? 'cdp' : 'local', cfg.mode === 'cdp' ? String(sec.cdpUrl || '') : '']);

// The browser for a connection: started on first use, then shared.
export async function getBrowser(ctx) {
  const id = ctx.upstream.id, cfg = ctx.upstream.config, sec = ctx.secrets;
  let b = browsers.get(id);
  if (b && b.sig !== sigOf(cfg, sec)) { await b.close('The connection settings changed.'); b = null; }
  if (!b) {
    if (cfg.mode !== 'cdp') {
      const st = settings();
      if (st.adminsOnlyLocal && ctx.session.role !== 'admin') throw new Error('Only admins may run browsers on this server. Use a remote DevTools (CDP) endpoint instead.');
      const n = [...browsers.values()].filter((x) => x.mode === 'local' && !x.dead).length;
      if (n >= st.maxLocal) throw new Error(`This server already runs ${n} browsers (the limit). Close one, or wait for an idle one to shut down.`);
    }
    b = new Browser(id, cfg, sec);
    browsers.set(id, b);
    b.ready = b.start().catch(async (e) => { await b.close(e.message); throw e; });
  }
  b.cfg = cfg; b.touch();
  await b.ready;
  if (b.dead) throw new Error('The browser stopped. Try again.');
  return b;
}

setInterval(() => {
  for (const b of browsers.values()) if (!b.viewers.size && Date.now() - b.lastUsed > IDLE_MS) b.close('Closed after 15 minutes idle.');
}, Math.min(60_000, IDLE_MS)).unref();
process.once('exit', () => { for (const b of browsers.values()) try { b.child?.kill('SIGTERM'); } catch {} });

// ---------------- agent (MCP) tools ----------------
async function agentBrowser(ctx, call, detail) {
  if (ctx.upstream.config.allowAgents === false) throw new Error(`Agent control is turned off for the browser "${ctx.upstream.name}". Turn on "Allow AI agents" in its connection settings.`);
  call.detail = detail;
  const b = await getBrowser(ctx);
  b.lastActor = 'agent'; b.dialogs = []; b.lastBlocked = '';
  b.broadcast({ t: 'agent', text: detail });
  return b;
}
async function page(b) {
  const tab = b.active;
  const v = await b.evalIn(tab, '({ url: location.href, title: document.title })', { timeout: 5000 }).catch(() => null);
  if (v) { tab.url = v.url; tab.title = v.title; }
  return { url: tab.url, title: tab.title };
}
// After an agent's action, a main-frame page outside the allowlist (e.g. served from cache, so the
// network filter never saw it) is left immediately.
async function enforceAllowlist(b) {
  if (b.lastBlocked) {
    const why = b.lastBlocked; b.lastBlocked = '';
    await b.settle(b.active, 3000);
    if (/^chrome-error:/.test((await page(b)).url)) { await b.history(b.active, -1).catch(() => {}); await b.settle(b.active, 5000); }
    throw new Error(`Blocked: ${why} The browser stayed on the previous page.`);
  }
  const list = opts(b.cfg).allowlist, tab = b.active;
  if (!list.length || !tab) return;
  await page(b);
  let host = '';
  try { const u = new URL(tab.url); if (!/^https?:$/.test(u.protocol)) return; host = u.hostname; } catch { return; }
  if (hostAllowed(host, list)) return;
  await b.history(tab, -1).catch(() => {});
  await b.settle(tab, 5000);
  try { const u = new URL((await page(b)).url); if (/^https?:$/.test(u.protocol) && !hostAllowed(u.hostname, list)) await b.navigate(tab, 'about:blank'); } catch {}
  throw new Error(`That led to ${host}, outside the domains agents may open (${list.join(', ')}). The browser went back.`);
}
const result = async (b, o) => { await enforceAllowlist(b); const r = { ...o, ...(await page(b)) }; return b.dialogs.length ? { ...r, dialogs: b.dialogs } : r; };
const locArgs = { ref: { type: 'number', description: 'Element ref from browser_snapshot' }, selector: { type: 'string', description: 'CSS selector (alternative to ref)' } };

async function needExec(ctx, what) {
  if (!ctx.session.viaAgent) return;
  const agents = await import('../../server/agents.js');
  const t = agents.listTokens(ctx.session.user).find((x) => x.id === ctx.session.viaAgent);
  if (!t?.perms.includes('exec')) throw new Error(`${what} needs the "exec" permission on this token.`);
}

export const tools = [
  { name: 'browser_navigate', perm: 'exec',
    description: 'Open a URL (http/https) in the shared browser tab and wait for it to load. The user can watch live. Then use browser_snapshot to read the page.',
    inputSchema: { properties: { url: { type: 'string' } }, required: ['url'] },
    async handler(ctx, a, call) {
      const url = checkUrl(normalizeInput(a.url), { ...opts(ctx.upstream.config), agent: true });
      const b = await agentBrowser(ctx, call, 'navigate ' + url.slice(0, 300));
      if (!opts(b.cfg).allowPrivate && await resolvesPrivate(new URL(url).hostname)) throw new Error(`${new URL(url).hostname} resolves to a private address; "Allow private network" is off for this browser.`);
      return b.run(async () => { await b.navigate(b.active, url); return result(b, { loading: b.active.loading }); });
    } },
  { name: 'browser_snapshot', perm: 'read',
    description: 'Read the current page: title, URL and a compact outline of visible text and interactive elements. Interactive elements have numbered refs like [3] to use with browser_click / browser_type. Refs change after each snapshot.',
    inputSchema: { properties: {} },
    async handler(ctx, a, call) {
      const b = await agentBrowser(ctx, call, 'snapshot');
      return b.run(async () => {
        const r = await b.evalIn(b.active, `(${collectSnapshot})(20000)`);
        return `Title: ${r.title}\nURL: ${r.url}\nViewport ${r.viewport.width}x${r.viewport.height}, scrolled ${r.viewport.scrollY}/${r.viewport.scrollHeight}px, ${r.refs} interactive element(s)${r.truncated ? ' (outline truncated; scroll and snapshot again for more)' : ''}\n\n${r.text}`;
      });
    } },
  { name: 'browser_click', perm: 'exec',
    description: 'Click an element by ref (from browser_snapshot) or CSS selector, or click viewport coordinates x,y (CSS pixels). Uses real mouse events.',
    inputSchema: { properties: { ...locArgs, x: { type: 'number' }, y: { type: 'number' } } },
    async handler(ctx, a, call) {
      const what = a.ref != null ? `[${a.ref}]` : a.selector ? a.selector : `${a.x},${a.y}`;
      const b = await agentBrowser(ctx, call, 'click ' + String(what).slice(0, 200));
      return b.run(async () => {
        const tab = b.active;
        let x = Number(a.x), y = Number(a.y), info = {};
        if (a.ref != null || a.selector) { info = await b.locate(tab, a); x = info.x; y = info.y; }
        else if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Give ref, selector, or x and y.');
        await b.mouseClick(tab, x, y);
        await b.settle(b.active);
        return result(b, { clicked: info.desc || `${Math.round(x)},${Math.round(y)}`, ...(info.covered ? { warning: 'Another element covered this one; the click may have hit that instead.' } : {}) });
      });
    } },
  { name: 'browser_type', perm: 'exec',
    description: 'Type text into an input, textarea or editable element (by ref or selector). Replaces the current value unless clear=false. submit=true presses Enter afterwards.',
    inputSchema: { properties: { ...locArgs, text: { type: 'string' }, submit: { type: 'boolean' }, clear: { type: 'boolean', description: 'Default true' } }, required: ['text'] },
    async handler(ctx, a, call) {
      const text = String(a.text ?? '');
      if (text.length > 20_000) throw new Error('text is over 20,000 characters.');
      const b = await agentBrowser(ctx, call, `type ${text.length} chars into ${a.ref != null ? '[' + a.ref + ']' : a.selector || '?'}${a.submit ? ' + Enter' : ''}`);
      return b.run(async () => {
        const tab = b.active;
        const info = await b.locate(tab, a, a.clear === false ? 'focus' : 'clear');
        if (!info.editable) { await b.mouseClick(tab, info.x, info.y); }
        if (text) await tab.session.send('Input.insertText', { text });
        else if (a.clear !== false) await b.pressKey(tab, 'Delete');
        if (a.submit) { await b.pressKey(tab, 'Enter'); await b.settle(b.active); }
        return result(b, { typed: text.length, into: info.desc });
      });
    } },
  { name: 'browser_press', perm: 'exec',
    description: 'Press a key or shortcut in the page: Enter, Tab, Escape, ArrowDown, PageDown, Backspace, F5, a single character, or combinations like Control+A, Shift+Tab.',
    inputSchema: { properties: { key: { type: 'string' } }, required: ['key'] },
    async handler(ctx, a, call) {
      parseKey(a.key);
      const b = await agentBrowser(ctx, call, 'press ' + String(a.key).slice(0, 40));
      return b.run(async () => { await b.pressKey(b.active, a.key); await b.settle(b.active); return result(b, {}); });
    } },
  { name: 'browser_scroll', perm: 'exec',
    description: 'Scroll the page (or the element under ref) by dy pixels (positive = down) and optional dx.',
    inputSchema: { properties: { dy: { type: 'number' }, dx: { type: 'number' }, ref: { type: 'number' } }, required: ['dy'] },
    async handler(ctx, a, call) {
      const b = await agentBrowser(ctx, call, `scroll ${a.dy}`);
      return b.run(async () => {
        const tab = b.active;
        let x = b.viewport.w / 2, y = b.viewport.h / 2;
        if (a.ref != null) ({ x, y } = await b.locate(tab, { ref: a.ref }));
        await tab.session.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: clamp(a.dx, -20000, 20000, 0), deltaY: clamp(a.dy, -20000, 20000, 0) });
        await sleep(350);
        const pos = await b.evalIn(tab, '({ scrollY: Math.round(scrollY), scrollHeight: (document.scrollingElement || document.documentElement).scrollHeight, innerHeight })');
        return { ...pos, ...(await page(b)) };
      });
    } },
  { name: 'browser_screenshot', perm: 'read',
    description: 'Capture the visible page as a PNG (under 1 MB, base64). Prefer browser_snapshot for reading text; use this when layout or images matter.',
    inputSchema: { properties: {} },
    async handler(ctx, a, call) {
      const b = await agentBrowser(ctx, call, 'screenshot');
      return b.run(async () => {
        const s = await b.screenshot(b.active);
        const w = Math.round(b.viewport.w * s.scale), h = Math.round(b.viewport.h * s.scale);
        const pg = await page(b);
        return { description: `Screenshot of "${pg.title || pg.url}", ${w}x${h} PNG, ${s.bytes} bytes`, ...pg, width: w, height: h, bytes: s.bytes, png_base64_truncated: false, png_base64: s.data };
      });
    } },
  { name: 'browser_evaluate', perm: 'exec',
    description: 'Run a JavaScript expression in the page and return its JSON value (promises are awaited). Only available when the browser\'s owner allows JavaScript evaluation by agents.',
    inputSchema: { properties: { expression: { type: 'string' } }, required: ['expression'] },
    async handler(ctx, a, call) {
      if (!ctx.upstream.config.allowEval) throw new Error(`JavaScript evaluation by agents is off for "${ctx.upstream.name}". The owner can turn on "Allow JavaScript evaluation by agents".`);
      const expr = String(a.expression || '');
      if (!expr.trim() || expr.length > 100_000) throw new Error('expression is empty or over 100,000 characters.');
      const b = await agentBrowser(ctx, call, 'evaluate ' + expr.slice(0, 200));
      return b.run(async () => {
        const v = await b.evalIn(b.active, expr, { timeout: 30_000 });
        let json = JSON.stringify(v === undefined ? null : v);
        const truncated = json.length > 50_000;
        if (truncated) json = json.slice(0, 50_000);
        return { result: truncated ? json : v ?? null, ...(truncated ? { truncated: true } : {}), ...(await page(b)) };
      });
    } },
  { name: 'browser_tabs', perm: 'read',
    description: 'List tabs (action=list), or open a new tab with url (action=open), close one (action=close, id), or switch the visible tab (action=switch, id). open/close/switch need the exec permission.',
    inputSchema: { properties: { action: { type: 'string', enum: ['list', 'open', 'close', 'switch'] }, id: { type: 'string' }, url: { type: 'string' } } },
    async handler(ctx, a, call) {
      const act = a.action || 'list';
      if (!['list', 'open', 'close', 'switch'].includes(act)) throw new Error('action must be list, open, close or switch');
      let url = null;
      if (act !== 'list') await needExec(ctx, `browser_tabs ${act}`);
      if (act === 'open' && a.url) url = checkUrl(normalizeInput(a.url), { ...opts(ctx.upstream.config), agent: true });
      const b = await agentBrowser(ctx, call, `tabs ${act}${a.id ? ' ' + a.id : ''}${url ? ' ' + url.slice(0, 200) : ''}`);
      return b.run(async () => {
        if (act === 'open') {
          if (url && !opts(b.cfg).allowPrivate && await resolvesPrivate(new URL(url).hostname)) throw new Error(`${new URL(url).hostname} resolves to a private address.`);
          const tab = await b.newTab(); await b.activate(tab);
          if (url) await b.navigate(tab, url);
        } else if (act === 'close' || act === 'switch') {
          const tab = b.tabs.get(String(a.id || ''));
          if (!tab) throw new Error(`No tab ${a.id}. Use action=list.`);
          if (act === 'close') { await b.cdp.send('Target.closeTarget', { targetId: tab.targetId }); await sleep(200); }
          else await b.activate(tab);
        }
        if (b.active) await page(b);
        if (act === 'open' && url) await enforceAllowlist(b);
        return [...b.tabs.values()].map((t) => ({ id: t.targetId, title: t.title, url: t.url, active: t === b.active }));
      });
    } },
];

// ---------------- protocol ----------------
const adapter = {
  kind: 'browser',
  icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9S14.5 18.4 12 21M12 3c-2.5 2.6-3.7 5.6-3.7 9s1.2 6.4 3.7 9",
  category: 'browser', monogram: 'WEB', order: 70,
  label: 'Browser',
  description: 'A headless Chromium you can watch and drive live, and let AI agents control.',
  tools,
  actions: { desktop: { viewer: 'viewer.js', label: 'Browser', icon: 'monitor' } },
  fields: [
    { key: 'mode', label: 'Where the browser runs', type: 'select', default: 'local', options: [{ value: 'local', label: 'On this webdesk server (headless Chromium)' }, { value: 'cdp', label: 'Existing DevTools endpoint (browserless, remote Chrome)' }] },
    { key: 'cdpUrl', label: 'DevTools URL (cdp mode): ws://…/devtools/browser/…, wss://… or http://host:9222', type: 'password', secret: true },
    { key: 'startUrl', label: 'Start page', type: 'text' },
    { key: 'width', label: 'Viewport width', type: 'number', default: 1280 },
    { key: 'height', label: 'Viewport height', type: 'number', default: 800 },
    { key: 'allowAgents', label: 'Allow AI agents to control this browser (MCP)', type: 'checkbox', default: true },
    { key: 'allowlist', label: 'Domains agents may open (one per line, subdomains included; blank = any)', type: 'textarea' },
    { key: 'allowEval', label: 'Allow JavaScript evaluation by agents', type: 'checkbox', default: false },
    { key: 'allowPrivate', label: 'Allow private network (localhost, LAN, 169.254.x / cloud metadata)', type: 'checkbox', default: false },
  ],
  async listDevices(ctx) {
    const c = ctx.upstream.config, b = browsers.get(ctx.upstream.id);
    let name = 'Browser';
    try { if (b?.active?.url && /^https?:/.test(b.active.url)) name = new URL(b.active.url).hostname; else if (c.startUrl) name = new URL(normalizeInput(c.startUrl)).hostname; } catch {}
    return [{ id: 'browser', name, platform: c.mode === 'cdp' ? 'Chrome (remote)' : 'Chromium', online: true, actions: ['desktop'] }];
  },
  async viewerConfig(ctx) { return { publicMode: ctx.session.publicMode, viewport: sizeOf(ctx.upstream.config) }; },
  async wsSession(ctx, ws, { query }) {
    const send = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
    const o = query.get('origin');
    // Without WEBREMOTE_PUBLIC_URL (development) the viewer tells us the gateway's origin; never trust it in production.
    try { if (o && !process.env.WEBREMOTE_PUBLIC_URL && SELF_ORIGINS.size < 20) { const u = new URL(o); if (/^https?:$/.test(u.protocol)) SELF_ORIGINS.add(u.origin); } } catch {}
    let b;
    try { b = await getBrowser(ctx); } catch (e) { send({ t: 'error', message: e.message }); if (ws.readyState <= 1) ws.close(1000); return; }
    if (ws.readyState !== 1) return;
    await b.addViewer(ws, ctx, query);
  },
};

export default function setup(webdesk) {
  webdesk.settings([
    { key: 'adminsOnlyLocal', label: 'Only admins may run browsers on this server (local mode)', type: 'checkbox' },
    { key: 'maxLocal', label: 'Most local browsers running at once', type: 'number' },
  ]);
  settings = () => { const v = webdesk.getSettings(); return { adminsOnlyLocal: !!v.adminsOnlyLocal, maxLocal: clamp(v.maxLocal, 1, 50, 4) }; };
  webdesk.protocol(adapter);
  webdesk.on('upstream.delete', (e) => {
    const id = String(e.upstream?.id || '').replace(/[^A-Za-z0-9_-]/g, '');
    if (!id || e.upstream?.kind !== 'browser') return;
    const b = browsers.get(id);
    Promise.resolve(b?.close('This browser was deleted.')).then(() => {
      const env = { PATH: process.env.PATH, WEBDESK_WS_ROOT: ROOT };
      const p = sandbox.enabled() ? sandbox.wipeBrowser(id) : spawn('sh', [RUNNER, 'wipe', id], { env, stdio: 'ignore' });
      p?.on('error', () => {});
    });
  });
  webdesk.on('upstream.update', (e) => { const b = browsers.get(e.upstream?.id); if (b) b.touch(); });
}

// For tests and the /tmp harness.
export const _internals = { browsers, Browser, opts, isPrivateHost, adapter };
