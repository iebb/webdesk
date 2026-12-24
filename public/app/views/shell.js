// The frame around every view: sidebar, session tabs, and the current view.
import { t } from '../../i18n/index.js';
import { brand } from './auth-screens.js';
import { chat, chatPanel, toggleChat } from './chat.js';
import { pickKind } from './connection-form.js';
import { renderConnections } from './connections.js';
import { loadUpstreams, renderDevices } from './devices.js';
import { $, h, root } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { importSessions } from './import-sessions.js';
import { byKind, kindShort } from '../core/kinds.js';
import { PAL_KEY, openPalette } from './palette.js';
import { pageLabel, pageOf } from '../core/plugin-pages.js';
import { go, syncUrl } from '../core/router.js';
import { openSettings } from './settings.js';
import { logout } from '../core/signout.js';
import { activeSession, state } from '../core/state.js';
import { pressable } from '../core/ui.js';

export function renderShell() {
  const named = (label) => (activeSession() ? { title: label, 'aria-label': label } : {}); // inside a session only the icons show
  const nav = (id, ic, label, count) => h('button', { ...named(label), class: 'nav' + (state.view === id && !activeSession() ? ' active' : ''), onclick: () => go(id) }, icon(ic), h('span', { class: 'label' }, label), count != null && h('span', { class: 'count' }, count));
  const total = [...state.devices.values()].filter(Array.isArray).reduce((n, l) => n + l.length, 0);
  const side = h('aside', { class: 'side' }, brand(),
    h('button', { ...named(t('pal.title')), class: 'nav palbtn', title: `${t('pal.title')} (${PAL_KEY})`, onclick: () => openPalette() }, icon('search'), h('span', { class: 'label' }, t('pal.short')), h('kbd', {}, PAL_KEY)),
    nav('devices', 'devices', t('nav.devices'), total || null),
    nav('connections', 'links', t('nav.connections'), state.upstreams.length || null),
    ...state.pages.filter((pg) => !pg.adminOnly).map((pg) => nav('pg:' + pg.path, pg.icon || 'plug', pageLabel(pg))),
    state.assistant?.enabled && h('button', { ...named(t('chat.title')), class: 'nav' + (chat.open ? ' active' : ''), onclick: () => toggleChat() }, icon('agent'), h('span', { class: 'label' }, t('chat.title'))),
    h('div', { class: 'sect' }, t('nav.account')),
    nav('security', 'gear', t('nav.settings')),
    state.me.role === 'admin' && nav('admin', 'users', t('nav.admin')),
    h('div', { class: 'spacer' }),
    h('div', { class: 'me' }, h('button', { type: 'button', class: 'avatar', title: t('nav.settings'), onclick: () => openSettings('account') }, state.me.user.slice(0, 1).toUpperCase()),
      h('div', { class: 'who' }, h('button', { type: 'button', class: 'linkish whoname', title: t('nav.settings'), onclick: () => openSettings('account') }, state.me.user), h('span', { class: 'muted small', id: state.me.publicMode ? 'idle' : null }, state.me.publicMode ? t('me.shared') : t('me.ownShort'))),
      h('button', { class: 'btn ghost iconbtn', title: t('me.signOut'), onclick: () => logout(false) }, icon('logout'))));
  const strip = h('div', { class: 'sesstrip' }, [...state.sessions.entries()].map(([key, s]) =>
    h('div', { class: 'stab' + (state.view === key ? ' active' : ''), onclick: () => go(key), ...pressable(() => go(key), s.title) }, s.dot, s.title,
      h('button', { class: 'x re', title: t('sess.reconnect'), 'aria-label': t('sess.reconnect'), onclick: (e) => { e.stopPropagation(); s.reconnect(); } }, icon('refresh')),
      h('button', { class: 'x', title: t('sess.disconnect'), onclick: (e) => { e.stopPropagation(); s.leave(); } }, '×'))));
  const main = h('main', { class: 'main', id: 'main' }, strip);
  const sess = activeSession();
  if (sess) main.append(sess.el);
  else main.append(...renderView());
  for (const s of state.sessions.values()) if (s !== sess) s.el.hidden = true;
  if (sess) sess.el.hidden = false;
  // Keep live session elements attached so their video keeps playing.
  const park = h('div', { hidden: true }, [...state.sessions.values()].filter((s) => s !== sess).map((s) => s.el));
  root().replaceChildren(h('div', { class: 'shell' + (sess ? ' in-session' : '') + (chat.open ? ' with-chat' : '') }, side, chat.open && chatPanel(), main), park);
  if (sess) sess.focus?.();
  syncUrl();
}

function topbar(title, ...right) { return h('div', { class: 'topbar' }, h('h1', {}, title), ...right); }

function renderView() {
  if (state.view === 'connections') return [topbar(t('nav.connections'), h('button', { class: 'btn', onclick: importSessions }, icon('folder'), t('imp.button')), h('button', { class: 'btn primary', onclick: pickKind }, icon('plus'), t('conn.add'))), h('div', { class: 'content' }, renderConnections())];
  if (state.view === 'security') return [topbar(t('nav.settings')), h('div', { class: 'content', id: 'security' }, h('div', { class: 'skeleton', style: 'max-width:860px;height:120px' }))];
  { const pg = pageOf(state.view); if (pg) return [topbar(pageLabel(pg)), h('div', { class: 'content', id: 'plugpage' }, h('div', { class: 'skeleton', style: 'max-width:860px;height:120px' }))]; }
  if (state.view === 'admin') return [topbar(t('nav.admin')), h('div', { class: 'content', id: 'admin' }, h('div', { class: 'skeleton', style: 'max-width:860px;height:120px' }))];
  const search = h('input', { type: 'search', placeholder: t('dev.search'), value: state.query, autocomplete: 'off', oninput: (e) => { state.query = e.target.value; $('#devgrid').replaceChildren(...renderDevices()); } });
  return [topbar(t('nav.devices'), h('div', { class: 'search' }, icon('search'), search), h('button', { class: 'icon-act', title: t('common.refresh'), onclick: () => loadUpstreams() }, icon('refresh'))),
    h('div', { class: 'content' },
      state.upstreams.length > 0 && h('div', { class: 'filters' }, [['all', t('dev.filterAll')], ['online', t('dev.filterOnline')], ...[...state.kinds].sort(byKind).filter((k) => state.upstreams.some((u) => u.kind === k.kind)).map((k) => [k.kind, kindShort(k)])].map(([id, label]) =>
        h('button', { class: 'btn sm' + (state.filter === id ? ' on' : ''), onclick: () => { state.filter = id; renderShell(); } }, label))),
      h('div', { id: 'devgrid' }, ...renderDevices()))];
}
