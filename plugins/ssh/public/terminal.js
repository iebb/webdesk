// Web SSH terminal: xterm.js (/sdk/term.js); the gateway runs the SSH client (../server/connect.js) and keeps
// the terminal running when this page goes away (../server/shells.js). A dropped connection is picked up again
// by itself. Host-key confirmation and password / two-factor prompts come from /sdk/prompts.js.
import { keepAlive } from '/sdk/keepalive.js';
import { createTerminal } from '/sdk/term.js';
import { handlePrompt } from '/sdk/prompts.js';
import { t, register } from '/i18n/index.js';
import strings from './i18n.js';
import { shellsPanel } from './shells-panel.js';
register('ssh', strings);

const last = new Map(); // connection and kind -> the terminal this page showed last, so Reconnect finds it
const RETRY_MS = [300, 1000, 2000, 4000, 8000, 15000, 15000, 15000];

export async function mount(container, { upstream, wsUrl, viewerConfig, device, onStatus, onClose }) {
  const mode = viewerConfig.mode === 'agent' ? 'agent' : 'terminal', key = `${upstream.id}:${mode}`;
  const enc = new TextEncoder();
  let heard = 0, asked = 0; // when the gateway last said something, and when it was last asked for a sign of life
  let ws = null, ready = false, disposed = false, id = '', tries = 0, timer = null, ended = '', held = []; // held: typed while reconnecting
  const say = (o) => { if (ws?.readyState === 1) ws.send(JSON.stringify(o)); };
  const note = (text, color = 90) => term.write(`\r\n\x1b[${color}m${text}\x1b[0m\r\n`);
  const term = await createTerminal(container, {
    publicMode: viewerConfig.publicMode, title: device.name,
    onData: (d) => input(enc.encode(d)),
    onBinary: (d) => input(Uint8Array.from(d, (c) => c.charCodeAt(0))),
    onResize: (cols, rows) => say({ t: 'resize', cols, rows }),
  });
  const panel = shellsPanel(container, { ask: say, focus: () => term.focus(), open: (x) => { drop(); tries = 0; id = ''; term.restore(''); connect(x); } });
  onStatus('');
  connect(last.get(key));

  function input(bytes) { if (ready && ws?.readyState === 1) ws.send(bytes); else if (id && !ended && held.length < 200) held.push(bytes); }
  function drop() { ready = false; held = []; clearTimeout(timer); const old = ws; ws = null; try { old?.close(); } catch {} }
  function connect(which) {
    if (!id) term.setStatus(t('ssh.term.connecting', { name: device.name }));
    ended = ''; ready = false; asked = 0;
    const sock = ws = new WebSocket(`${wsUrl}?mode=${mode}&cols=${term.cols}&rows=${term.rows}${which ? '&shell=' + encodeURIComponent(which) : ''}`);
    keepAlive(sock);
    sock.binaryType = 'arraybuffer';
    sock.onmessage = (e) => {
      if (sock !== ws) return;
      heard = Date.now();
      if (typeof e.data !== 'string') { term.write(new Uint8Array(e.data)); return; }
      const m = JSON.parse(e.data);
      if (handlePrompt(container, sock, m, { onWait: (s) => { term.setStatus(s); term.focus(); } })) { term.setStatus(''); return; }
      if (m.t === 'ready') {
        if (m.gone && id) { term.restore(''); held = []; } // meant for the terminal that is gone
        id = m.id; last.set(key, id); tries = 0; term.setStatus(''); term.focus();
        if (m.gone) note(`[${t('ssh.term.gone')}]`);
        say({ t: 'resize', cols: term.cols, rows: term.rows });
        ready = true; for (const b of held.splice(0)) input(b);
      } else if (m.t === 'screen') term.restore(m.data);
      else if (m.t === 'shells') panel.show(m.list);
      else if (m.t === 'exit') { ended = t('ssh.disconnected'); last.delete(key); note(`[${m.code != null ? t('ssh.term.exitedCode', { code: m.code }) : t('ssh.term.exited')}]`); }
      else if (m.t === 'lost') { ended = t('ssh.term.hostLost'); last.delete(key); }
      else if (m.t === 'taken') ended = t('ssh.term.taken');
      else if (m.t === 'error') { ended = m.message; note(m.message, 31); }
    };
    sock.onclose = (e) => {
      if (disposed || sock !== ws) return;
      ws = null; ready = false;
      // 44xx: webdesk closed it on purpose (signed out, session over). Otherwise the way here broke: try again.
      if (!ended && id && e.code < 4400 && tries < RETRY_MS.length) return again();
      term.setStatus(''); onClose(ended || t('ssh.disconnected'));
    };
  }
  function again() { term.setStatus(t('ssh.term.reconnecting')); timer = setTimeout(() => connect(id), RETRY_MS[tries++]); }
  // After sleep or a change of network the browser can believe for minutes that a dead connection is fine. Ask.
  const probe = () => { if (ready && ws?.readyState === 1 && asked <= heard && !document.hidden) { asked = Date.now(); say({ t: 'ping' }); } };
  const pulse = setInterval(() => {
    if (!ready || ws?.readyState !== 1) return;
    if (asked > heard && Date.now() - asked > 8000) { const dead = ws; ws = null; ready = false; try { dead.close(); } catch {} again(); }
    else if (Date.now() - heard > 15_000) probe();
  }, 2000);
  document.addEventListener('visibilitychange', probe);
  const online = () => { if (!ws && timer && !disposed) { clearTimeout(timer); connect(id); } };
  addEventListener('online', online);

  return {
    tools: [...term.tools, ...(mode === 'terminal' ? [{ id: 'shells', icon: 'terminal', label: t('ssh.shells.title'), run: () => panel.toggle() }] : [])],
    focus: () => term.focus(),
    /** Closing the tab leaves it running; the End button doesn't. */
    keeps: () => !!id && !ended && mode === 'terminal' && !!viewerConfig.keeps,
    end() { last.delete(key); say({ t: 'end' }); },
    dispose() { disposed = true; clearInterval(pulse); document.removeEventListener('visibilitychange', probe); removeEventListener('online', online); drop(); panel.dispose(); term.dispose(); container.querySelectorAll('.termcard').forEach((e) => e.remove()); },
  };
}
