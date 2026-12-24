// Resources view: device cards, grouped and filtered.
import { t } from '../../i18n/index.js';
import { api } from '../core/api.js';
import { pickKind } from './connection-form.js';
import { qrLogin } from './connections.js';
import { h } from '../core/dom.js';
import { P, icon } from '../core/icons.js';
import { byKind, kindMark, kindOf, platformOf } from '../core/kinds.js';
import { CATS, deviceMenu, folderCard, newFolder, orgKey } from './organizer.js';
import { openSession } from '../session/session.js';
import { renderShell } from './shell.js';
import { activeSession, state } from '../core/state.js';
import { pressable } from '../core/ui.js';

export function renderDevices() {
  if (!state.upstreams.length) return [h('div', { class: 'empty' }, h('h3', {}, t('dev.emptyTitle')), h('p', {}, t('dev.emptyText')), h('button', { class: 'btn primary', onclick: pickKind }, icon('plus'), t('conn.add')))];
  const q = state.query.trim().toLowerCase();
  const items = [], notices = []; let loading = false;
  for (const u of state.upstreams) {
    if (!['all', 'online'].includes(state.filter) && state.filter !== u.kind) continue;
    const list = state.devices.get(u.id);
    const note = (msg, ...btn) => notices.push(h('div', { class: 'row' }, h('div', { class: 'kicon' + (kindOf(u.kind)?.icon ? '' : ' mono') }, kindMark(u.kind)), h('div', { class: 'grow' }, h('b', {}, u.name), h('span', {}, msg)), h('div', { class: 'acts' }, ...btn)));
    if (u.signedIn === false) { note(t('dev.signedOut'), h('button', { class: 'btn sm primary', onclick: () => qrLogin(u) }, icon('qr'), t('dev.signInQr'))); continue; }
    if (list === undefined) { loading = true; continue; }
    if (list instanceof Error) { note(list.message); continue; }
    for (const d of list) {
      if (state.filter === 'online' && d.online === false) continue;
      items.push({ u, d, key: orgKey(u, d) });
    }
  }
  items.sort((a, b) => (b.d.online === true) - (a.d.online === true) || String(a.d.name ?? '').localeCompare(String(b.d.name ?? '')));
  const folders = state.org.folders;
  const ids = new Set(folders.map((f) => f.id));
  if (state.folder && !ids.has(state.folder)) state.folder = null;
  const where = (i) => (ids.has(state.org.place[i.key]) ? state.org.place[i.key] : null);
  const countIn = (fid) => items.filter((i) => where(i) === fid).length + folders.filter((x) => x.parent === fid).reduce((n, x) => n + countIn(x.id), 0);
  const out = [];

  // breadcrumb
  const trail = []; let x = folders.find((f) => f.id === state.folder), n = 0;
  while (x && n++ < 32) { trail.unshift(x); x = folders.find((f) => f.id === x.parent); }
  if (trail.length) out.push(h('div', { class: 'crumbs' },
    h('button', { onclick: () => { state.folder = null; renderShell(); } }, t('org.root')),
    trail.map((f, k) => [h('span', {}, '/'), k === trail.length - 1 ? h('b', {}, f.name) : h('button', { onclick: () => { state.folder = f.id; renderShell(); } }, f.name)])));

  if (notices.length && !state.folder && !q) out.push(h('div', { class: 'section-h' }, h('h3', {}, t('org.attention'))), h('div', { class: 'card notices' }, notices));

  const byCat = (list) => {
    for (const [cat, label] of CATS) {
      const group = list.filter((i) => { const c = kindOf(i.u.kind)?.category; return c === cat || (cat === 'other' && !CATS.some(([cc]) => cc === c)); });
      if (!group.length) continue;
      out.push(h('div', { class: 'section-h' }, h('h3', {}, t(label)), h('span', { class: 'muted small' }, group.length)), h('div', { class: 'rgrid' }, group.map((i) => deviceCard(i.u, i.d))));
    }
  };

  if (q) { // search: flat results across every folder
    const hits = items.filter((i) => `${i.d.name} ${i.d.platform || ''} ${i.d.address || ''} ${i.u.name} ${state.org.memos[i.key] || ''}`.toLowerCase().includes(q));
    const fhits = folders.filter((f) => f.name.toLowerCase().includes(q));
    if (fhits.length) out.push(h('div', { class: 'section-h' }, h('h3', {}, t('org.folders'))), h('div', { class: 'fgrid' }, fhits.map((f) => folderCard(f, countIn(f.id)))));
    if (hits.length) byCat(hits);
    return out.length ? out : [h('div', { class: 'empty' }, h('p', {}, t('dev.noMatch')))];
  }

  // folder cards for this level, then a "new folder" card
  const sub = folders.filter((f) => (f.parent || null) === state.folder);
  out.push(h('div', { class: 'section-h' }, h('h3', {}, t('org.folders')), h('span', { class: 'muted small' }, sub.length || '')),
    h('div', { class: 'fgrid' }, sub.map((f) => folderCard(f, countIn(f.id))),
      h('button', { class: 'fcard add', onclick: () => newFolder(state.folder) }, h('div', { class: 'fico' }, icon('plus')), h('div', { class: 'fmeta' }, h('b', {}, t('org.newFolder'))))));

  const here = items.filter((i) => where(i) === state.folder);
  if (here.length) byCat(here);
  else if (state.folder) out.push(h('p', { class: 'muted small' }, t('org.empty')));
  if (loading) out.push(h('div', { class: 'rgrid' }, h('div', { class: 'skeleton short' }), h('div', { class: 'skeleton short' })));
  return out;
}

function deviceCard(u, d) {
  const [, , label] = platformOf(u, d);
  const off = d.online === false && !d.probed; // a failed reachability check still lets you try
  const k = kindOf(u.kind) || {};
  // Actions come from the protocol plugin (desktop, terminal, editor, files, ...); a device may offer a subset.
  const all = k.actions || [{ id: 'desktop', label: t('dev.connect'), icon: 'monitor' }];
  const acts = d.actions ? all.filter((x) => d.actions.includes(x.id)) : all;
  const main = acts[0] || all[0];
  const connect = () => !off && openSession(u, d, main.id);
  const key = orgKey(u, d);
  const thumb = state.thumbs[key], memo = state.org.memos[key];
  const cardLabel = off ? `${d.name} · ${t('dev.offline')}` : `${main.label}: ${d.name}`;
  return h('div', { class: `rcard${off ? ' offline' : ''}`, onclick: connect, title: cardLabel, ...pressable(connect, cardLabel), 'aria-disabled': off ? 'true' : null },
    h('div', { class: 'rbadge' + (thumb ? ' thumb' : ''), style: thumb ? `background-image:url("${thumb.image}")` : null },
      !thumb && kindMark(u.kind), h('i', { class: 'dot ' + (d.online === false ? 'off' : d.online ? 'on' : ''), title: d.online === false ? t('dev.offline') : null })),
    h('div', { class: 'rmeta' },
      h('b', { title: d.address ? `${d.name} · ${d.address}` : d.name }, d.name),
      h('span', {}, d.running > 0 && h('em', { class: 'runs' }, d.running === 1 ? t('dev.runningOne') : t('dev.running', { n: d.running })), memo ? [icon('note'), ' ', memo.split('\n')[0]] : `${label} · ${d.address || u.name}`)),
    h('div', { class: 'racts' },
      // the rest are in the menu, so the name stays readable
      !off && acts.slice(1, 5).map((a) => h('button', { class: 'icon-act', title: a.label, onclick: (e) => { e.stopPropagation(); openSession(u, d, a.id); } }, icon(P[a.icon] ? a.icon : 'monitor'))),
      h('button', { class: 'icon-act', title: t('org.more'), onclick: (e) => { e.stopPropagation(); deviceMenu(u, d); } }, icon('dots'))));
}

// Background data (device lists, snapshots) redraws only the list views; Settings and Admin load their
// own content and would otherwise be wiped back to a skeleton.
export const refreshLists = () => { if (state.me && !activeSession() && ['devices', 'connections'].includes(state.view)) renderShell(); };
export async function loadUpstreams() {
  state.upstreams = (await api('upstreams')).sort(byKind);
  for (const id of [...state.devices.keys()]) if (!state.upstreams.some((u) => u.id === id)) state.devices.delete(id);
  refreshLists();
  await Promise.all(state.upstreams.filter((u) => u.available && u.signedIn !== false).map(loadDevices));
}
export async function loadDevices(u) {
  // Every device gets a string id and name, whatever the plugin returned (sorting, search and cards rely on it).
  try {
    const list = await api(`upstreams/${u.id}/devices`, { bg: true });
    if (!Array.isArray(list)) throw new Error(t('dev.badList'));
    // Where a connection is one machine, it goes by the name you gave it, with its address underneath.
    const single = kindOf(u.kind)?.single && list.length === 1;
    state.devices.set(u.id, list.filter((d) => d && typeof d === 'object').map((d) => {
      const name = String(d.name || d.id || u.name || '—');
      return { ...d, id: String(d.id ?? ''), name: single ? u.name : name, address: single ? name : '' };
    }));
  } catch (e) { state.devices.set(u.id, e); }
  refreshLists();
}
