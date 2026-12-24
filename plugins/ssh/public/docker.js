// Containers of an SSH host: state, figures, logs, and a shell inside (../server/docker.js).
import { keepAlive } from '/sdk/keepalive.js';
import { handlePrompt } from '/sdk/prompts.js';
import { createTerminal } from '/sdk/term.js';
import { h } from '/app/core/dom.js';
import { icon } from '/app/core/icons.js';
import { toast } from '/app/core/ui.js';
import { t, register } from '/i18n/index.js';
import strings from './i18n.js';
import { bytes } from './monitor.js';
register('ssh', strings);

const EVERY_MS = 6000;
export async function mount(container, { wsUrl, viewerConfig, onStatus, onClose }) {
  if (!document.querySelector('link[data-sshdk]')) document.head.append(h('link', { rel: 'stylesheet', href: '/plugins/ssh/docker.css', 'data-sshdk': '1' }));
  let disposed = false, error = '', items = null, figures = {}, none = null, timer = null, view = null, n = 0;
  const busy = new Map(); // container id -> what was asked of it
  const filter = h('input', { type: 'search', placeholder: t('ssh.dk.filter'), 'aria-label': t('ssh.dk.filter'), spellcheck: 'false', autocapitalize: 'off', oninput: () => draw() });
  const count = h('span', { class: 'muted small' }), body = h('div', { class: 'dk-body' });
  const listView = h('div', { class: 'dk-list' }, h('div', { class: 'dk-head' }, h('h3', {}, t('ssh.dk.title')), count, filter), body);
  const root = h('div', { class: 'dk' }, listView);
  container.append(root);

  const ws = new WebSocket(`${wsUrl}?mode=docker`), enc = new TextEncoder();
  ws.binaryType = 'arraybuffer';
  keepAlive(ws);
  const say = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  const button = (ic, label, run, cls = '') => h('button', { type: 'button', class: 'btn sm ' + cls, title: label, 'aria-label': label, onclick: run }, icon(ic));

  // ---- the list ----
  const name = (c) => (c.project && c.service ? c.service : c.name);
  function act(c, verb) {
    if (verb !== 'start' && !confirm(t(verb === 'stop' ? 'ssh.dk.stopConfirm' : 'ssh.dk.restartConfirm', { name: c.name }))) return;
    busy.set(c.id, verb); say({ t: 'act', id: c.id, act: verb }); draw();
  }
  function row(c) {
    const s = figures[c.id.slice(0, 12)], up = c.state === 'running', doing = busy.get(c.id);
    const tone = c.bad ? 'bad' : up ? 'on' : c.state === 'paused' ? 'warn' : 'off';
    return h('div', { class: 'dk-row' }, h('i', { class: 'dot ' + tone, title: c.state }),
      h('div', { class: 'dk-name' }, h('b', { title: c.name }, name(c)), h('span', { class: 'muted small', title: c.image }, c.image)),
      h('div', { class: 'dk-state' }, h('span', {}, doing ? t('ssh.dk.working') : c.status), c.ports.length > 0 && h('span', { class: 'muted small' }, t('ssh.dk.ports', { list: c.ports.join(', ') }))),
      h('div', { class: 'dk-num' }, up && s ? h('span', {}, `${s.cpu < 10 ? s.cpu.toFixed(1) : Math.round(s.cpu)}%`) : '–', h('span', { class: 'muted small' }, t('ssh.mon.cpu'))),
      h('div', { class: 'dk-num' }, up && s ? h('span', { title: s.limit ? t('ssh.mon.of', { used: bytes(s.mem), total: bytes(s.limit) }) : null }, bytes(s.mem)) : '–', h('span', { class: 'muted small' }, t('ssh.mon.memory'))),
      h('div', { class: 'acts' }, button('note', t('ssh.dk.logs'), () => open(c, 'logs')), up && button('terminal', t('ssh.dk.shell'), () => open(c, 'shell')),
        up ? [button('refresh', t('ssh.dk.restart'), () => act(c, 'restart')), button('stop', t('ssh.dk.stop'), () => act(c, 'stop'))] : button('play', t('ssh.dk.start'), () => act(c, 'start'))));
  }
  function draw() {
    if (none) {
      count.textContent = '';
      const help = { missing: 'ssh.dk.missing', denied: 'ssh.dk.denied', off: 'ssh.dk.off', other: 'ssh.dk.other' }[none.why];
      body.replaceChildren(h('div', { class: 'empty' }, h('h3', {}, t('ssh.dk.noneTitle')), h('p', {}, t(help)), none.why === 'denied' && h('div', { class: 'codeline' }, 'sudo usermod -aG docker $USER'), none.why !== 'denied' && none.detail && h('div', { class: 'codeline' }, none.detail), h('button', { type: 'button', class: 'btn', onclick: () => say({ t: 'list' }) }, icon('refresh'), t('ssh.dk.again'))));
      return;
    }
    if (!items) { body.replaceChildren(h('div', { class: 'skeleton', style: 'height:160px' })); return; }
    const q = filter.value.trim().toLowerCase(), hits = items.filter((c) => `${c.name} ${c.image} ${c.project} ${c.state}`.toLowerCase().includes(q));
    count.textContent = t('ssh.dk.count', { up: items.filter((c) => c.state === 'running').length, all: items.length });
    const groups = new Map(); for (const c of hits) groups.set(c.project, [...(groups.get(c.project) || []), c]);
    body.replaceChildren(...(hits.length ? [...groups].map(([p, list]) => h('section', { class: 'dk-group' }, (p || groups.size > 1) && h('h4', {}, p || t('ssh.dk.alone')), h('div', { class: 'dk-rows' }, list.map(row))))
      : [h('div', { class: 'empty' }, h('p', {}, t(items.length ? 'ssh.dk.noMatch' : 'ssh.dk.empty')))]));
  }

  // ---- logs, or a shell ----
  async function open(c, kind) {
    const mine = view = { n: ++n & 255, kind, c, term: null };
    const tab = (k, label) => h('button', { type: 'button', class: 'btn sm' + (kind === k ? ' on' : ''), 'aria-pressed': String(kind === k), disabled: k === 'shell' && c.state !== 'running', onclick: () => kind !== k && open(c, k) }, label);
    const box = h('div', { class: 'dk-term' });
    listView.hidden = true;
    root.replaceChildren(listView, h('div', { class: 'dk-bar' }, h('button', { type: 'button', class: 'btn sm ghost', onclick: back }, icon('back'), t('ssh.dk.back')), h('b', { title: c.name }, c.name), h('div', { class: 'filters' }, tab('logs', t('ssh.dk.logs')), tab('shell', t('ssh.dk.shell')))), box);
    const term = await createTerminal(box, { publicMode: viewerConfig.publicMode, title: c.name,
      onData: (d) => { if (kind === 'shell' && view === mine && ws.readyState === 1) ws.send(enc.encode(d)); },
      onResize: (cols, rows) => { if (mine.asked && view === mine) say({ t: 'resize', cols, rows }); } });
    if (view !== mine || disposed) return term.dispose();
    mine.term = term; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    mine.asked = true; say({ t: kind, id: c.id, name: c.name, n: mine.n, cols: term.cols, rows: term.rows });
    term.focus();
  }
  function back() { say({ t: 'close' }); view?.term?.dispose(); view = null; listView.hidden = false; root.replaceChildren(listView); say({ t: 'list' }); }

  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') { const d = new Uint8Array(e.data); if (view && d[0] === view.n) view.term?.write(d.subarray(1)); return; }
    const m = JSON.parse(e.data);
    if (handlePrompt(container, ws, m, { onWait: onStatus })) return onStatus('');
    if (m.t === 'error') error = m.message;
    else if (m.t === 'ready') { onStatus(''); draw(); timer = setInterval(() => { if (!document.hidden && !view && root.clientWidth) say({ t: 'list' }); }, EVERY_MS); }
    else if (m.t === 'list') { none = null; items = m.items; draw(); }
    else if (m.t === 'stats') { figures = m.items; if (items) draw(); }
    else if (m.t === 'none') { none = m; draw(); }
    else if (m.t === 'acted') { busy.delete(m.id); if (m.message) toast(m.message, true); draw(); }
    else if (m.t === 'end' && view && m.n === view.n) view.term?.write(`\r\n\x1b[90m[${t(view.kind === 'logs' ? 'ssh.dk.logsEnd' : m.code === 126 || m.code === 127 ? 'ssh.dk.noShell' : 'ssh.dk.shellEnd')}]\x1b[0m\r\n`);
  };
  ws.onclose = () => { clearInterval(timer); if (!disposed) onClose(error || t('ssh.disconnected')); };

  return { focus: () => (view?.term || filter).focus({ preventScroll: true }), dispose() { disposed = true; clearInterval(timer); try { ws.close(); } catch {} view?.term?.dispose(); root.remove(); container.querySelectorAll('.termcard').forEach((c) => c.remove()); } };
}
