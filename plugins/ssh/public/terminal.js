// Web SSH terminal: xterm.js (/sdk/term.js); the gateway runs the SSH client (../server/connect.js).
// Host-key confirmation and password / two-factor prompts come from /sdk/prompts.js.
import { keepAlive } from '/sdk/keepalive.js';
import { createTerminal } from '/sdk/term.js';
import { handlePrompt } from '/sdk/prompts.js';
import { t, register } from '/i18n/index.js';
import strings from './i18n.js';
register('ssh', strings);

export async function mount(container, { wsUrl, viewerConfig, device, onStatus, onClose }) {
  let disposed = false;
  const enc = new TextEncoder();
  const term = await createTerminal(container, {
    publicMode: viewerConfig.publicMode, title: device.name,
    onData: (d) => { if (ws?.readyState === 1) ws.send(enc.encode(d)); },
    onBinary: (d) => { if (ws?.readyState === 1) ws.send(Uint8Array.from(d, (c) => c.charCodeAt(0))); },
    onResize: (cols, rows) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t: 'resize', cols, rows })); },
  });
  onStatus('');
  term.setStatus(t('ssh.term.connecting', { name: device.name }));
  const ws = new WebSocket(`${wsUrl}?mode=${viewerConfig.mode === 'agent' ? 'agent' : 'terminal'}&cols=${term.cols}&rows=${term.rows}`);
  keepAlive(ws);
  ws.binaryType = 'arraybuffer';
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') { term.write(new Uint8Array(e.data)); return; }
    const m = JSON.parse(e.data);
    if (handlePrompt(container, ws, m, { onWait: (t) => { term.setStatus(t); term.focus(); } })) { term.setStatus(''); return; }
    if (m.t === 'ready') { term.setStatus(''); term.focus(); ws.send(JSON.stringify({ t: 'resize', cols: term.cols, rows: term.rows })); }
    else if (m.t === 'exit') term.write(`\r\n\x1b[90m[${m.code != null ? t('ssh.term.exitedCode', { code: m.code }) : t('ssh.term.exited')}]\x1b[0m\r\n`);
    else if (m.t === 'error') { term.setStatus(''); term.write(`\r\n\x1b[31m${m.message}\x1b[0m\r\n`); }
  };
  ws.onclose = () => { if (!disposed) { term.setStatus(''); onClose(t('ssh.disconnected')); } };
  return {
    tools: term.tools,
    focus: () => term.focus(),
    dispose() { disposed = true; try { ws.close(); } catch {} term.dispose(); container.querySelectorAll('.termcard').forEach((e) => e.remove()); },
  };
}
