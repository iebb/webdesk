// Server monitor: live CPU, memory, load, network, disks and processes of an SSH host (../server/monitor.js).
import { keepAlive } from '/sdk/keepalive.js';
import { handlePrompt } from '/sdk/prompts.js';
import { lang, t, register } from '/i18n/index.js';
import strings from './i18n.js';
register('ssh', strings);

const EVERY_MS = 3000, WINDOW_MS = 180_000, W = 200, H = 40; // the graphs show the last three minutes, or less at first
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
const svg = (tag, attrs) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
export function bytes(n) {
  if (n == null) return '–';
  let i = 0; while (n >= 1024 && i < UNITS.length - 1) { n /= 1024; i++; }
  return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${UNITS[i]}`;
}
const percent = (n) => (n == null ? '–' : `${n < 10 ? n.toFixed(1) : Math.round(n)}%`);
const perSecond = (n) => (n == null ? '–' : bytes(n) + '/s');
export function duration(s) {
  if (s == null) return '';
  const d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
  return d ? t('ssh.mon.days', { d, h }) : h ? t('ssh.mon.hours', { h, m }) : t('ssh.mon.minutes', { m });
}

/** A figure with its last three minutes. Hover or touch the graph to read an earlier value. */
function tile(label, format, { max, meter = false } = {}) {
  const value = el('b', { className: 'mon-value', textContent: '–' }), note = el('span', { className: 'mon-note' });
  const fill = el('i'), bar = meter ? el('div', { className: 'mon-meter' }, fill) : null;
  const g = svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'mon-line', 'aria-hidden': 'true' });
  const area = svg('path', { class: 'mon-area' }), line = svg('path', { class: 'mon-stroke' }), cross = svg('path', { class: 'mon-cross' });
  g.append(area, line, cross);
  const plot = el('div', { className: 'mon-plot' }, g);
  const root = el('div', { className: 'mon-tile' }, el('span', { className: 'mon-label', textContent: label }), value, note, bar, plot);
  let points = [], now = 0, text = '', at = null, span = WINDOW_MS;
  const x = (p) => W - (now - p.at) / span * W;
  const show = () => {
    const p = at == null || !points.length ? null : points.reduce((a, b) => (Math.abs(x(b) - at) < Math.abs(x(a) - at) ? b : a));
    note.textContent = p ? `${format(p.v)} · ${t('ssh.mon.ago', { n: Math.round((now - p.at) / 1000) })}` : text;
    note.classList.toggle('past', !!p);
    cross.setAttribute('d', p ? `M${x(p).toFixed(1)} 0V${H}` : '');
  };
  plot.addEventListener('pointermove', (e) => { const r = plot.getBoundingClientRect(); at = (e.clientX - r.left) / r.width * W; show(); });
  plot.addEventListener('pointerleave', () => { at = null; show(); });
  return { root, set(v, sub, time, level) {
    now = time; text = sub; value.textContent = format(v);
    if (v != null) points.push({ at: time, v });
    points = points.filter((p) => time - p.at <= WINDOW_MS);
    span = Math.min(WINDOW_MS, Math.max(30_000, points.length ? time - points[0].at : 0));
    const top = max || Math.max(1e-9, ...points.map((p) => p.v)) * 1.15, y = (p) => (H - 1 - Math.min(1, p.v / top) * (H - 3)).toFixed(1);
    const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)} ${y(p)}`).join('');
    line.setAttribute('d', d);
    area.setAttribute('d', points.length > 1 ? `${d}L${x(points.at(-1)).toFixed(1)} ${H}L${x(points[0]).toFixed(1)} ${H}Z` : '');
    if (bar) { fill.style.width = `${Math.min(100, v || 0)}%`; bar.dataset.level = level || ''; }
    show();
  } };
}
const levelOf = (pct) => (pct >= 95 ? 'bad' : pct >= 85 ? 'warn' : '');

export async function mount(container, { wsUrl, device, onStatus, onClose }) {
  if (!document.querySelector('link[data-sshmon]')) { const l = el('link', { rel: 'stylesheet', href: '/plugins/ssh/monitor.css' }); l.dataset.sshmon = '1'; document.head.append(l); }
  let disposed = false, sort = 'cpu', timer = null, error = '';
  const title = el('b', { textContent: device.name }), sub = el('span', { className: 'muted small', textContent: t('ssh.mon.starting') });
  const tiles = {
    cpu: tile(t('ssh.mon.cpu'), percent, { max: 100 }), mem: tile(t('ssh.mon.memory'), percent, { max: 100, meter: true }),
    load: tile(t('ssh.mon.load'), (n) => (n == null ? '–' : n.toFixed(2))), rx: tile(t('ssh.mon.received'), perSecond), tx: tile(t('ssh.mon.sent'), perSecond),
  };
  const disks = el('div', { className: 'mon-disks' });
  const search = el('input', { type: 'search', className: 'mon-search', placeholder: t('ssh.mon.filter'), spellcheck: false, oninput: () => soon() });
  search.setAttribute('aria-label', t('ssh.mon.filter'));
  const count = el('span', { className: 'muted small' }), rows = el('tbody');
  const heads = {}, by = (key, label) => { const b = heads[key] = el('button', { type: 'button', textContent: label, onclick: () => { sort = key; drawSort(); soon(); } }); return el('th', { className: 'num' }, b); };
  const table = el('table', { className: 'mon-table' }, el('thead', {}, el('tr', {}, el('th', { textContent: t('ssh.mon.process') }), by('cpu', t('ssh.mon.cpu')), by('mem', t('ssh.mon.memory')), el('th', { textContent: t('ssh.mon.user') }), el('th', { className: 'num', textContent: 'PID' }))), rows);
  const drawSort = () => { for (const [k, b] of Object.entries(heads)) { b.classList.toggle('on', k === sort); b.parentNode.setAttribute('aria-sort', k === sort ? 'descending' : 'none'); } };
  drawSort();
  const root = el('div', { className: 'mon' },
    el('header', { className: 'mon-head' }, title, sub),
    el('div', { className: 'mon-tiles' }, ...Object.values(tiles).map((x) => x.root)),
    disks,
    el('div', { className: 'mon-procs' }, el('div', { className: 'mon-bar' }, el('h3', { textContent: t('ssh.mon.processes') }), count, search), el('div', { className: 'mon-scroll' }, table)));
  container.append(root);

  const ws = new WebSocket(`${wsUrl}?mode=monitor`);
  keepAlive(ws);
  // Only ask while someone can see it.
  const ask = () => { if (ws.readyState === 1 && !document.hidden && root.clientWidth) ws.send(JSON.stringify({ t: 'sample', q: search.value.trim(), sort })); };
  let quick = null; const soon = () => { clearTimeout(quick); quick = setTimeout(ask, 950); };
  let host = {};
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (handlePrompt(container, ws, m, { onWait: (s) => { sub.textContent = s; } })) return onStatus('');
    if (m.t === 'error') { error = m.message; return; }
    if (m.t === 'host') { host = m; title.textContent = m.name || device.name; return; }
    if (m.t === 'ready') { onStatus(''); ask(); timer = setInterval(ask, EVERY_MS); return; }
    if (m.t === 'sample') { if (m.cpu == null) soon(); draw(m); }
  };
  ws.onclose = () => { clearInterval(timer); if (!disposed) onClose(error || t('ssh.disconnected')); };

  function draw(s) {
    const now = Date.now(), pct = s.mem.total && s.mem.used != null ? 100 * s.mem.used / s.mem.total : null;
    sub.textContent = [host.os || host.kernel, host.os && host.kernel, s.uptime != null && t('ssh.mon.up', { time: duration(s.uptime) })].filter(Boolean).join(' · ');
    tiles.cpu.set(s.cpu, s.cpu == null ? t('ssh.mon.measuring') : t(s.cores === 1 ? 'ssh.mon.core' : 'ssh.mon.cores', { n: s.cores }), now);
    tiles.mem.set(pct, t('ssh.mon.of', { used: bytes(s.mem.used), total: bytes(s.mem.total) }) + (s.mem.swapUsed ? ` · ${t('ssh.mon.swap', { n: bytes(s.mem.swapUsed) })}` : ''), now, levelOf(pct));
    tiles.load.set(s.load[0] ?? null, s.load.length > 2 ? t('ssh.mon.loads', { five: s.load[1].toFixed(2), fifteen: s.load[2].toFixed(2) }) : '', now);
    tiles.rx.set(s.rx, s.rx == null ? t('ssh.mon.measuring') : t('ssh.mon.network'), now); tiles.tx.set(s.tx, s.tx == null ? t('ssh.mon.measuring') : t('ssh.mon.network'), now);
    disks.replaceChildren(...s.disks.map((d) => {
      const p = d.total ? 100 * d.used / d.total : 0, level = levelOf(p), fill = el('i'); fill.style.width = `${p}%`;
      const bar = el('div', { className: 'mon-meter' }, fill); bar.dataset.level = level;
      return el('div', { className: 'mon-disk' }, el('b', { textContent: d.mount, title: d.mount }), bar,
        el('span', { className: 'muted small', textContent: `${percent(p)} · ${t('ssh.mon.free', { n: bytes(d.total - d.used) })}${level ? ` · ${t(level === 'bad' ? 'ssh.mon.full' : 'ssh.mon.nearlyFull')}` : ''}` }));
    }));
    const n = new Intl.NumberFormat(lang());
    count.textContent = s.found === s.total ? n.format(s.total) : `${n.format(s.found)} / ${n.format(s.total)}`;
    rows.replaceChildren(...(s.procs.length ? s.procs.map((p) => el('tr', {}, el('td', { className: 'cmd', textContent: p.cmd, title: p.cmd }), el('td', { className: 'num', textContent: percent(p.cpu) }), el('td', { className: 'num', textContent: bytes(p.mem) }), el('td', { textContent: p.user }), el('td', { className: 'num', textContent: p.pid })))
      : [el('tr', {}, el('td', { colSpan: 5, className: 'muted', textContent: t(s.total ? 'ssh.mon.noMatch' : 'ssh.mon.noProcs') }))]));
  }

  return { focus: () => search.focus({ preventScroll: true }), dispose() { disposed = true; clearInterval(timer); clearTimeout(quick); try { ws.close(); } catch {} root.remove(); container.querySelectorAll('.termcard').forEach((e) => e.remove()); } };
}
