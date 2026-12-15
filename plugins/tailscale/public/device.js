// Tailscale device details: status, addresses, routes; can webdesk reach it; add it as a connection.
import { t, register } from '/i18n/index.js';
import strings from './i18n.js';
register('tailscale', strings);

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); for (const k of kids.flat()) if (k != null && k !== false) e.append(k); return e; };
const when = (s) => (s ? new Date(s).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

export async function mount(container, { upstream, device, viewerConfig: cfg, onStatus, onClose }) {
  const post = async (path, body) => {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': cfg.csrf }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  };
  const x = (name, body) => post(`/api/upstreams/${encodeURIComponent(upstream.id)}/x/${name}`, body);
  const root = el('div', { className: 'content tsdev', style: 'height:100%;overflow:auto;background:var(--bg)' });
  container.append(root);
  let d;
  try { d = await x('device', { id: device.id, fresh: true }); } catch (e) { onClose?.(e.message); return { dispose() { root.remove(); } }; }
  onStatus?.('');

  const note = el('p', { className: 'muted small', style: 'margin:8px 0 0' });
  const say = (msg, bad = false) => { note.textContent = msg; note.style.color = bad ? 'var(--danger)' : ''; };
  const copyBtn = (v) => el('button', { type: 'button', className: 'btn sm ghost', textContent: t('tailscale.copy'), onclick: () => navigator.clipboard?.writeText(v).then(() => say(t('tailscale.copied', { v }))) });
  const row = (label, ...value) => el('div', { className: 'row' }, el('div', { className: 'grow' }, el('span', { textContent: label }), el('b', { style: 'white-space:normal' }, ...value)));
  const chip = (txt, cls = '') => el('span', { className: 'chip ' + cls, textContent: txt, style: 'margin-right:6px' });

  const reach = el('div', {}, el('span', { className: 'muted small', textContent: t('tailscale.checking') }));
  const kinds = await fetch('/api/kinds').then((r) => r.json()).catch(() => []);
  const can = (k) => Array.isArray(kinds) && kinds.some((x) => x.kind === k);
  const add = async (kind) => {
    const name = prompt(t('tailscale.name'), d.name); if (!name) return;
    const values = { host: d.ip };
    if (kind === 'ssh') { const u = prompt(t('tailscale.username'), 'root'); if (!u) return; values.username = u; }
    try { await post('/api/upstreams', { kind, name, values }); say(t('tailscale.added', { name })); }
    catch (e) { say(t('tailscale.failed', { msg: e.message }), true); }
  };

  root.append(el('div', { className: 'cards' },
    el('div', { className: 'card' },
      el('h3', {}, d.name, ' ', chip(d.online ? t('tailscale.online') : d.online === false ? t('tailscale.offline') : '?', d.online ? 'ok' : ''), !d.authorized && chip(t('tailscale.notAuthorized'), 'warn')),
      el('p', { className: 'desc' }, [d.os, d.user, d.lastSeen && !d.online ? t('tailscale.lastSeen', { when: when(d.lastSeen) }) : null].filter(Boolean).join(' · ')),
      row(t('tailscale.ips'), ...d.addresses.map((a) => el('span', { style: 'margin-right:6px' }, el('span', { className: 'mono', textContent: a + ' ' }), copyBtn(a)))),
      d.fqdn && row(t('tailscale.dns'), el('span', { className: 'mono', textContent: d.fqdn.replace(/\.$/, '') + ' ' }), copyBtn(d.fqdn.replace(/\.$/, ''))),
      row(t('tailscale.tags'), d.tags.length ? d.tags.map((x) => chip(x)) : t('tailscale.none')),
      row(t('tailscale.keyExpiry'), d.keyExpiryDisabled ? t('tailscale.never') : when(d.keyExpiry) || '—'),
      row(t('tailscale.version'), d.clientVersion || '—', d.updateAvailable ? chip(t('tailscale.updateAvailable'), 'warn') : null),
      (d.routes.advertised.length > 0) && row(t('tailscale.routes'), d.routes.advertised.map((r) => chip(r + (d.routes.enabled.includes(r) ? '' : ' ' + t('tailscale.notApproved'), d.routes.enabled.includes(r) ? 'ok' : 'warn'))))),
    el('div', { className: 'card' }, el('h3', {}, t('tailscale.reach')), reach),
    el('div', { className: 'card' }, el('h3', {}, t('tailscale.add')), el('p', { className: 'desc' }, t('tailscale.addHint', { ip: d.ip })),
      el('div', { className: 'acts' },
        can('ssh') && el('button', { type: 'button', className: 'btn sm', textContent: 'SSH', onclick: () => add('ssh') }),
        can('rdp') && el('button', { type: 'button', className: 'btn sm', textContent: 'RDP', onclick: () => add('rdp') }),
        can('vnc') && el('button', { type: 'button', className: 'btn sm', textContent: 'VNC', onclick: () => add('vnc') })),
      note)));

  x('probe', { id: d.id }).then((r) => {
    const any = Object.values(r).some(Boolean);
    reach.replaceChildren(el('div', {}, ...Object.entries(r).map(([k, ok]) => chip(`${k.toUpperCase()} ${ok ? t('tailscale.reachYes') : t('tailscale.reachNo')}`, ok ? 'ok' : ''))),
      !any && el('p', { className: 'muted small', style: 'margin:8px 0 0', textContent: t('tailscale.reachHint') }));
  }, (e) => reach.replaceChildren(el('span', { className: 'err', textContent: e.message })));

  return { focus() {}, dispose() { root.remove(); } };
}
