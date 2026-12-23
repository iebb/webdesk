// Workspace terminal: the agent's tmux session on the webdesk server, in /sdk/term.js.
import { keepAlive } from '/sdk/keepalive.js';
import { createTerminal } from '/sdk/term.js';
import { t, register } from '/i18n/index.js';
import strings from './i18n.js';
register('workspace', strings);

export async function mount(container, { wsUrl, viewerConfig, device, onStatus, onClose }) {
  let disposed = false;
  const enc = new TextEncoder();
  const term = await createTerminal(container, {
    publicMode: viewerConfig.publicMode, title: device.name,
    onData: (d) => ws?.readyState === 1 && ws.send(enc.encode(d)),
    onBinary: (d) => ws?.readyState === 1 && ws.send(Uint8Array.from(d, (c) => c.charCodeAt(0))),
    onResize: (cols, rows) => ws?.readyState === 1 && ws.send(JSON.stringify({ t: 'resize', cols, rows })),
  });
  onStatus('');
  term.setStatus(t('workspace.starting'));
  const ws = new WebSocket(`${wsUrl}?cols=${term.cols}&rows=${term.rows}${viewerConfig.login ? '&login=1' : ''}`);
  keepAlive(ws);
  ws.binaryType = 'arraybuffer';
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') { term.write(new Uint8Array(e.data)); return; }
    const m = JSON.parse(e.data);
    if (m.t === 'ready') {
      term.setStatus(''); term.focus();
      if (!m.connections) term.write(`\x1b[90m[webdesk] ${t('workspace.noConns')}\x1b[0m\r\n`);
    } else if (m.t === 'error') { term.setStatus(''); term.write(`\r\n\x1b[31m${m.message}\x1b[0m\r\n`); }
  };
  ws.onclose = () => { if (!disposed) onClose(t('workspace.detached')); };
  return {
    tools: term.tools,
    focus: () => term.focus(),
    dispose() { disposed = true; try { ws.close(); } catch {} term.dispose(); },
  };
}
