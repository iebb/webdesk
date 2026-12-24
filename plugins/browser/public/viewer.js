import { keepAlive } from '/sdk/keepalive.js';
// Browser viewer: draws the gateway's JPEG screencast on a canvas and forwards mouse, keyboard,
// IME/paste text and size changes. Protocol: see plugins/browser/server/index.js.
const CSS = `
.wdb{position:absolute;inset:0;display:flex;flex-direction:column;background:var(--bg);color:var(--ink)}
.wdb-bar{display:flex;align-items:center;gap:6px;padding:5px 8px;background:var(--bg2);border-bottom:1px solid var(--line);flex:none}
.wdb-grp{display:inline-flex;border:1px solid var(--line2);border-radius:8px;overflow:hidden;flex:none}
.wdb-grp button{width:28px;height:26px;display:grid;place-items:center;border:0;background:var(--panel2);color:var(--muted);cursor:pointer;padding:0}
.wdb-grp button+button{border-left:1px solid var(--line2)}
.wdb-grp button:hover:not(:disabled){color:var(--ink);background:var(--panel)}
.wdb-grp button:disabled{opacity:.4;cursor:default}
.wdb-grp svg{width:15px;height:15px}
.wdb-addr{flex:1;min-width:0;height:28px;padding:3px 10px;border-radius:8px;font-size:12.5px;background:var(--bg);border:1px solid var(--line2)}
.wdb-tabs{width:auto;max-width:180px;height:28px;padding:2px 6px;border-radius:8px;font-size:12px;background:var(--panel2)}
.wdb-agent{font-size:11.5px;padding:2px 9px;border-radius:99px;border:1px solid color-mix(in srgb,var(--accent) 45%,transparent);color:var(--accent-text);white-space:nowrap;max-width:280px;overflow:hidden;text-overflow:ellipsis;flex:none}
.wdb-stage{position:relative;flex:1;min-height:0;overflow:hidden;display:grid;place-items:center;outline:none}
.wdb-stage canvas{display:block;cursor:default;touch-action:none;image-rendering:auto}
.wdb-kbd{position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;padding:0;border:0;resize:none;pointer-events:none;min-height:0}
.wdb-toast{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);max-width:min(560px,90%);background:var(--panel);border:1px solid var(--line2);box-shadow:var(--shadow);border-radius:10px;padding:8px 12px;font-size:12.5px;color:var(--ink2);pointer-events:none;transition:opacity .2s}
.wdb-toast.bad{color:var(--danger)}
`;
const ICON = {
  back: '<path d="M15 18l-6-6 6-6"/>',
  fwd: '<path d="M9 18l6-6-6-6"/>',
  reload: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  stop: '<path d="M6 6l12 12M18 6L6 18"/>',
};
const svg = (p) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const el = (tag, props = {}, html) => { const e = Object.assign(document.createElement(tag), props); if (html) e.innerHTML = html; return e; };

export async function mount(container, { wsUrl, viewerConfig = {}, publicMode, onStatus = () => {}, onClose = () => {} }) {
  const noClipboard = !!(publicMode ?? viewerConfig.publicMode);
  if (!document.getElementById('wdb-css')) document.head.append(el('style', { id: 'wdb-css', textContent: CSS }));

  const root = el('div', { className: 'wdb' });
  const bar = el('div', { className: 'wdb-bar' });
  const grp = el('div', { className: 'wdb-grp' });
  const bBack = el('button', { type: 'button', title: 'Back', disabled: true }, svg(ICON.back));
  const bFwd = el('button', { type: 'button', title: 'Forward', disabled: true }, svg(ICON.fwd));
  const bReload = el('button', { type: 'button', title: 'Reload' }, svg(ICON.reload));
  grp.append(bBack, bFwd, bReload);
  const addr = el('input', { className: 'wdb-addr', type: 'text', spellcheck: false, autocomplete: 'off', placeholder: 'Enter a URL' });
  addr.setAttribute('autocapitalize', 'off');
  const tabsSel = el('select', { className: 'wdb-tabs', hidden: true, title: 'Tabs' });
  const agentBadge = el('span', { className: 'wdb-agent', hidden: true });
  bar.append(grp, addr, tabsSel, agentBadge);
  const stage = el('div', { className: 'wdb-stage' });
  const canvas = el('canvas', { width: 0, height: 0 });
  const kbd = el('textarea', { className: 'wdb-kbd', autocomplete: 'off', spellcheck: false });
  kbd.setAttribute('autocapitalize', 'off'); kbd.setAttribute('autocorrect', 'off');
  const toast = el('div', { className: 'wdb-toast', hidden: true });
  stage.append(canvas, kbd, toast);
  root.append(bar, stage);
  container.append(root);
  const g = canvas.getContext('2d');

  // ---------------- socket ----------------
  const u = new URL(wsUrl, location.href);
  u.searchParams.set('origin', location.origin);
  if (stage.clientWidth && stage.clientHeight) { u.searchParams.set('w', stage.clientWidth); u.searchParams.set('h', stage.clientHeight); }
  const ws = new WebSocket(u);
  keepAlive(ws);
  ws.binaryType = 'blob';
  const send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  let closed = false, lastError = '', loading = false, frames = 0, bytes = 0, fpsCount = 0, fps = 0;
  onStatus('Starting the browser…');
  const fpsTimer = setInterval(() => { fps = fpsCount; fpsCount = 0; }, 1000);

  // Draw only the newest frame; drop any that arrive while one is decoding.
  let pending = null, decoding = false;
  const draw = async () => {
    if (decoding || !pending) return;
    decoding = true;
    const blob = pending; pending = null;
    try {
      const bmp = await createImageBitmap(blob);
      if (canvas.width !== bmp.width || canvas.height !== bmp.height) { canvas.width = bmp.width; canvas.height = bmp.height; fit(); }
      g.drawImage(bmp, 0, 0); bmp.close?.();
      if (!frames++) onStatus('');
    } catch {}
    decoding = false;
    if (pending) draw();
  };

  ws.onmessage = (ev) => {
    if (typeof ev.data !== 'string') { pending = ev.data; bytes += ev.data.size; fpsCount++; draw(); return; }
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.t === 'state') {
      if (document.activeElement !== addr) addr.value = m.url === 'about:blank' ? '' : m.url || '';
      bBack.disabled = !m.canGoBack; bFwd.disabled = !m.canGoForward;
      loading = !!m.loading; bReload.innerHTML = svg(loading ? ICON.stop : ICON.reload); bReload.title = loading ? 'Stop' : 'Reload';
      tabsSel.hidden = !(m.tabs?.length > 1);
      tabsSel.replaceChildren(...(m.tabs || []).map((t) => el('option', { value: t.id, selected: t.active, textContent: (t.title || t.url || 'New tab').slice(0, 60) })));
      if (!frames) onStatus('');
    } else if (m.t === 'blocked') show(m.message, true);
    else if (m.t === 'notice') show(m.text);
    else if (m.t === 'agent') { agentBadge.textContent = 'Agent: ' + m.text; agentBadge.title = m.text; agentBadge.hidden = false; clearTimeout(agentBadge._t); agentBadge._t = setTimeout(() => { agentBadge.hidden = true; }, 6000); }
    else if (m.t === 'clipboard') { if (!noClipboard && navigator.clipboard) navigator.clipboard.writeText(m.text).catch(() => {}); }
    else if (m.t === 'error') { lastError = m.message; onStatus(''); }
  };
  ws.onclose = () => { if (!closed) { closed = true; onClose(lastError || 'Disconnected.'); } };

  const show = (text, bad) => {
    toast.textContent = text; toast.className = 'wdb-toast' + (bad ? ' bad' : ''); toast.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => { toast.hidden = true; }, 5000);
  };

  // ---------------- layout ----------------
  const fit = () => {
    const W = stage.clientWidth, H = stage.clientHeight;
    if (!W || !H || !canvas.width) return;
    const s = Math.min(W / canvas.width, H / canvas.height);
    canvas.style.width = Math.floor(canvas.width * s) + 'px'; canvas.style.height = Math.floor(canvas.height * s) + 'px';
  };
  let sizeTimer;
  const ro = new ResizeObserver(() => {
    if (!stage.clientWidth || !stage.clientHeight) return; // hidden tab
    fit();
    clearTimeout(sizeTimer);
    sizeTimer = setTimeout(() => send({ t: 'resize', w: stage.clientWidth, h: stage.clientHeight }), 200);
  });
  ro.observe(stage);

  // ---------------- mouse ----------------
  const mods = (e) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }; };
  const BTN = ['left', 'middle', 'right', 'back', 'forward'];
  let clicks = { n: 0, at: 0, x: 0, y: 0 }, moveQ = null;
  const focusKbd = () => { if (document.activeElement !== kbd) kbd.focus({ preventScroll: true }); };
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault(); focusKbd();
    canvas.setPointerCapture?.(e.pointerId);
    const now = performance.now();
    clicks = now - clicks.at < 400 && Math.abs(e.clientX - clicks.x) < 5 && Math.abs(e.clientY - clicks.y) < 5 ? { n: Math.min(3, clicks.n + 1), at: now, x: e.clientX, y: e.clientY } : { n: 1, at: now, x: e.clientX, y: e.clientY };
    send({ t: 'mouse', type: 'mousePressed', ...pos(e), button: BTN[e.button] || 'left', buttons: e.buttons, clickCount: clicks.n, modifiers: mods(e) });
  });
  canvas.addEventListener('pointerup', (e) => {
    send({ t: 'mouse', type: 'mouseReleased', ...pos(e), button: BTN[e.button] || 'left', buttons: e.buttons, clickCount: clicks.n, modifiers: mods(e) });
  });
  canvas.addEventListener('pointermove', (e) => {
    const first = !moveQ;
    moveQ = { t: 'mouse', type: 'mouseMoved', ...pos(e), buttons: e.buttons, button: e.buttons & 1 ? 'left' : e.buttons & 2 ? 'right' : e.buttons & 4 ? 'middle' : 'none', modifiers: mods(e) };
    if (first) requestAnimationFrame(() => { if (moveQ) send(moveQ); moveQ = null; });
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
    send({ t: 'mouse', type: 'mouseWheel', ...pos(e), dx: e.deltaX * k, dy: e.deltaY * k, modifiers: mods(e) });
  }, { passive: false });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---------------- keyboard ----------------
  const keyMsg = (type, e) => ({ t: 'key', type, key: e.key, code: e.code, keyCode: e.keyCode, location: e.location, modifiers: mods(e), repeat: e.repeat,
    text: type === 'keyDown' ? (e.key === 'Enter' ? '\r' : e.key.length === 1 ? e.key : undefined) : undefined });
  kbd.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return; // IME: wait for compositionend
    const cmd = (e.ctrlKey || e.metaKey) && !e.altKey, k = e.key.toLowerCase();
    if (cmd && k === 'v') return; // let the paste event deliver the text
    if (cmd && k === 'l') { e.preventDefault(); addr.focus(); addr.select(); return; }
    if (cmd && (k === 'c' || k === 'x') && !noClipboard) send({ t: 'copy' });
    e.preventDefault();
    send(keyMsg('keyDown', e));
  });
  kbd.addEventListener('keyup', (e) => { if (e.isComposing || e.keyCode === 229) return; e.preventDefault(); send(keyMsg('keyUp', e)); });
  kbd.addEventListener('compositionend', () => { if (kbd.value) { send({ t: 'text', text: kbd.value }); kbd.value = ''; } });
  kbd.addEventListener('input', (e) => { if (e.isComposing) return; if (kbd.value) { send({ t: 'text', text: kbd.value }); kbd.value = ''; } });
  kbd.addEventListener('paste', (e) => {
    e.preventDefault();
    if (noClipboard) { show('Clipboard is off on shared computers.'); return; }
    const t = e.clipboardData?.getData('text/plain');
    if (t) send({ t: 'text', text: t });
  });
  stage.addEventListener('pointerdown', (e) => { if (e.target === stage) focusKbd(); });

  // ---------------- URL bar ----------------
  bBack.onclick = () => { send({ t: 'nav', op: 'back' }); focusKbd(); };
  bFwd.onclick = () => { send({ t: 'nav', op: 'forward' }); focusKbd(); };
  bReload.onclick = () => { send({ t: 'nav', op: loading ? 'stop' : 'reload' }); focusKbd(); };
  addr.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && addr.value.trim()) { e.preventDefault(); send({ t: 'nav', op: 'go', url: addr.value.trim() }); focusKbd(); }
    else if (e.key === 'Escape') { addr.blur(); focusKbd(); }
  });
  addr.addEventListener('focus', () => addr.select());
  tabsSel.onchange = () => { send({ t: 'tab', id: tabsSel.value }); focusKbd(); };

  focusKbd();
  const pressKey = (name) => {
    const codes = { Enter: 13, Backspace: 8, Tab: 9, Escape: 27 };
    const e = { key: name, code: name, keyCode: codes[name] || 0, location: 0, repeat: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
    send(keyMsg('keyDown', e)); send(keyMsg('keyUp', e));
  };
  return {
    focus: focusKbd,
    snapshot: () => (canvas.width ? canvas : null),
    typeText(text) { const parts = String(text).split('\n'); parts.forEach((p, i) => { if (p) send({ t: 'text', text: p }); if (i < parts.length - 1) pressKey('Enter'); }); },
    pressKey,
    stats: async () => ({ fps, bytes, width: canvas.width, height: canvas.height, route: 'screencast' }),
    dispose() { closed = true; clearInterval(fpsTimer); clearTimeout(sizeTimer); ro.disconnect(); try { ws.close(); } catch {} root.remove(); },
  };
}
