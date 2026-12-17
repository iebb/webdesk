// Input from the people watching.
import { clamp, opts } from './config.js';
import { MAC_COMMANDS } from './keys.js';
import { checkUrl, normalizeInput, resolvesPrivate } from './policy.js';
import { selectionText } from './snapshot.js';

// What a person watching does: mouse, keys, text, tabs, navigation.
export async function handleInput(b, ws, ctx, m) {
  const tab = b.active;
  if (!tab) return;
  const s = tab.session;
  // Deliberate input hands control back to the person (the agent allowlist stops applying).
  if (m.t === 'key' || m.t === 'text' || m.t === 'nav' || m.type === 'mousePressed') b.lastActor = 'user';
  if (m.t === 'mouse') {
    if (!/^(mouseMoved|mousePressed|mouseReleased|mouseWheel)$/.test(m.type)) return;
    const W = b.meta?.deviceWidth || b.viewport.w, H = b.meta?.deviceHeight || b.viewport.h;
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
    if (!b.isMac && mods & 4 && !(mods & 2)) mods = (mods & ~4) | 2;
    if (key === 'Meta' && !b.isMac) return;
    const text = m.type === 'keyDown' && typeof m.text === 'string' && !(mods & 6) ? m.text.slice(0, 8) : undefined;
    const ev = { type: text ? 'keyDown' : m.type === 'keyDown' ? 'rawKeyDown' : 'keyUp', key, code: String(m.code || '').slice(0, 32), windowsVirtualKeyCode: m.keyCode | 0, nativeVirtualKeyCode: m.keyCode | 0, modifiers: mods, location: m.location | 0, autoRepeat: !!m.repeat, ...(text ? { text, unmodifiedText: text } : {}) };
    if (b.isMac && mods & 4 && m.type === 'keyDown' && MAC_COMMANDS[key.toLowerCase()]) ev.commands = [mods & 8 && key.toLowerCase() === 'z' ? 'redo' : MAC_COMMANDS[key.toLowerCase()]];
    return s.send('Input.dispatchKeyEvent', ev);
  }
  if (m.t === 'text') return s.send('Input.insertText', { text: String(m.text || '').slice(0, 10_000) });
  if (m.t === 'resize') return b.setViewport(m.w, m.h);
  if (m.t === 'tab') { const t = b.tabs.get(String(m.id)); if (t) await b.activate(t); return; }
  if (m.t === 'copy') {
    if (ctx.session.publicMode) return;
    const text = await b.evalIn(tab, `(${selectionText})()`).catch(() => '');
    if (text && ws.readyState === 1) ws.send(JSON.stringify({ t: 'clipboard', text: String(text).slice(0, 1 << 20) }));
    return;
  }
  if (m.t === 'nav') {
    if (m.op === 'reload') return s.send('Page.reload');
    if (m.op === 'stop') return s.send('Page.stopLoading');
    if (m.op === 'back' || m.op === 'forward') return b.history(tab, m.op === 'back' ? -1 : 1);
    if (m.op === 'go') {
      let url;
      try { url = checkUrl(normalizeInput(m.url), { ...opts(b.cfg), allowBlank: true }); if (!opts(b.cfg).allowPrivate && await resolvesPrivate(new URL(url).hostname)) throw new Error(`${new URL(url).hostname} resolves to a private address. Turn on "Allow private network" to open it.`); }
      catch (e) { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'blocked', message: e.message })); return b.pushState(); }
      return b.navigate(tab, url, { wait: false });
    }
  }
}
