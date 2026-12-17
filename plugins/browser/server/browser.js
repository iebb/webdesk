// One running browser: its tabs, the live picture, and helpers for agents.
import * as addons from '#server/services/addons.js';
import { CDP } from './cdp.js';
import { PNG_MAX, browsers, clamp, opts, sleep } from './config.js';
import { guard } from './guard.js';
import { handleInput } from './input.js';
import { MAC_COMMANDS, parseKey, sigOf, sizeOf } from './keys.js';
import { remoteUrl, spawnLocal, stopChild } from './launch.js';
import { checkUrl, normalizeInput } from './policy.js';
import { locate } from './snapshot.js';

export class Browser {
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
    this.cdp = this.mode === 'cdp' ? await CDP.connect(await remoteUrl(this.secrets)) : await spawnLocal(this);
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
        await Promise.all([guard(this, s, null), ti.type === 'iframe' ? s.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }) : null]);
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
      guard(this, s, tab), s.send('Page.enable'), this.applyMetrics(tab),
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
      handleInput(this, ws, ctx, m).catch((e) => this.broadcast({ t: 'notice', text: e.message }));
    });
    if (this.castTab === this.active && this.lastFrame) ws.send(this.lastFrame, { binary: true });
    await this.startCast();
    this.pushState();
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
    if (child) stopChild(this, child);
    this.log('closed:', reason);
  }
}
