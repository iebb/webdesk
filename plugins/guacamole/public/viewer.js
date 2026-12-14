// RDP / VNC / SSH viewer: Apache guacamole-common-js over the gateway's guacd tunnel.
import Guacamole from './vendor/guacamole/guacamole-common.js';

export async function mount(container, { wsUrl, viewerConfig, onStatus, onClose }) {
  const tunnel = new Guacamole.WebSocketTunnel(wsUrl);
  const client = new Guacamole.Client(tunnel);
  const display = client.getDisplay();
  const holder = document.createElement('div');
  holder.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;overflow:hidden;outline:none;';
  holder.tabIndex = 0;
  const el = display.getElement();
  el.style.cursor = 'none';
  holder.append(el);
  container.append(holder);

  const fit = () => {
    const w = display.getWidth(), hh = display.getHeight();
    if (!w || !hh) return;
    display.scale(Math.min(container.clientWidth / w, container.clientHeight / hh, 1.5));
  };
  display.onresize = fit;
  const ro = new ResizeObserver(() => {
    if (!container.clientWidth || !container.clientHeight) return; // hidden tab
    fit();
    // RDP resizes the remote desktop to the tab; VNC/SSH just rescale.
    if (viewerConfig.protocol !== 'vnc') sendSize();
  });
  let sizeTimer;
  const sendSize = () => { clearTimeout(sizeTimer); sizeTimer = setTimeout(() => client.sendSize(container.clientWidth, container.clientHeight), 250); };

  const states = ['Connecting…', 'Connecting…', 'Waiting for the remote host…', '', 'Disconnecting…', 'Disconnected.'];
  client.onstatechange = (s) => { onStatus(states[s] ?? ''); if (s === 5) onClose('Disconnected.'); };
  client.onerror = (st) => onClose(`Error: ${st.message || 'connection failed'}`);
  tunnel.onerror = (st) => onClose(`Tunnel error: ${st.message || 'gateway closed the connection'}`);

  // Pointer: coordinates are in remote pixels, so undo the display scale.
  const mouse = new Guacamole.Mouse(el);
  const sendMouse = (s) => { if (document.activeElement !== holder) holder.focus(); client.sendMouseState(s, true); };
  mouse.onEach(['mousedown', 'mousemove', 'mouseup'], (e) => sendMouse(e.state));
  const touch = new Guacamole.Mouse.Touchscreen(el);
  touch.onEach(['mousedown', 'mousemove', 'mouseup'], (e) => sendMouse(e.state));

  // Keyboard only while this session's tab is visible and focused.
  const kb = new Guacamole.Keyboard(holder);
  kb.onkeydown = (k) => { client.sendKeyEvent(1, k); return false; };
  kb.onkeyup = (k) => client.sendKeyEvent(0, k);

  // Clipboard (text only), unless this is a public computer.
  if (!viewerConfig.publicMode && navigator.clipboard) {
    client.onclipboard = (stream, mime) => {
      if (!/^text\//.test(mime)) return;
      const r = new Guacamole.StringReader(stream); let t = '';
      r.ontext = (x) => { t += x; }; r.onend = () => navigator.clipboard.writeText(t).catch(() => {});
    };
    holder.addEventListener('focus', async () => {
      try { const t = await navigator.clipboard.readText(); if (t) { const s = client.createClipboardStream('text/plain'); const w = new Guacamole.StringWriter(s); w.sendText(t); w.sendEnd(); } } catch {}
    });
  }

  const q = new URLSearchParams({ width: container.clientWidth || 1280, height: container.clientHeight || 720, dpi: Math.round(96 * (devicePixelRatio || 1)), tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' });
  client.connect(q.toString());
  ro.observe(container);
  holder.focus();

  return {
    ctrlAltDel: viewerConfig.protocol === 'ssh' ? undefined : function ctrlAltDel() { for (const k of [0xffe3, 0xffe9, 0xffff]) client.sendKeyEvent(1, k); for (const k of [0xffff, 0xffe9, 0xffe3]) client.sendKeyEvent(0, k); },
    focus() { holder.focus(); },
    snapshot() { try { return display.flatten(); } catch { return null; } }, // a canvas of the whole remote screen
    // Soft keyboards: type text as keysyms (Latin-1 maps 1:1, everything else is 0x01000000 + code point).
    typeText(text) {
      for (const ch of text) {
        const cp = ch.codePointAt(0);
        const ks = ch === '\n' ? 0xff0d : cp < 0x100 ? cp : 0x01000000 + cp;
        client.sendKeyEvent(1, ks); client.sendKeyEvent(0, ks);
      }
    },
    pressKey(name) { const ks = { Backspace: 0xff08, Enter: 0xff0d, Tab: 0xff09, Escape: 0xff1b }[name]; if (ks) { client.sendKeyEvent(1, ks); client.sendKeyEvent(0, ks); } },
    dispose() { ro.disconnect(); kb.reset(); try { client.disconnect(); } catch {} holder.remove(); },
  };
}
