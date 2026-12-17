// Page addresses: every view has its own URL.
import { loadAdmin } from '../views/admin.js';
import { mountPage, unmountPage } from './plugin-pages.js';
import { openSession } from '../session/session.js';
import { loadSecurity } from '../views/settings.js';
import { renderShell } from '../views/shell.js';
import { state } from './state.js';

// Every view has its own address, so Back/Forward work and pages can be bookmarked or reloaded.
//   /resources[/f/<folder>]  /connections  /settings/<tab>  /admin  /open/<connection>/<device>[/<mode>]
const enc = encodeURIComponent;
function urlOf() {
  const v = state.view;
  if (v.startsWith('s:')) { const [, up, ...rest] = v.split(':'); const mode = rest.pop(); return `/open/${enc(up)}/${enc(rest.join(':'))}${mode ? '/' + enc(mode) : ''}`; }
  if (v === 'connections') return '/connections';
  if (v === 'security') return '/settings/' + (state.setTab || 'account');
  if (v === 'admin') return '/admin';
  if (v.startsWith('pg:')) return '/' + v.slice(3) + (state.pageRest ? '/' + state.pageRest.split('/').map(enc).join('/') : '');
  return state.folder ? `/resources/f/${enc(state.folder)}` : '/resources';
}
let routing = false;
/** While held, redraws leave the address alone (e.g. /open/… until its device list has loaded). */
export function holdUrl(on) { routing = on; }
export function syncUrl() {
  if (!state.me || routing) return;
  const u = urlOf();
  if (location.pathname !== u) history.pushState(null, '', u);
}
export function parseRoute(p = location.pathname) {
  const seg = p.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return ''; } });
  if (seg[0] === 'connections') return { view: 'connections' };
  if (seg[0] === 'settings') return { view: 'security', tab: seg[1] || 'account' };
  if (seg[0] === 'admin') return { view: 'admin' };
  if (seg[0] && state.pages.some((x) => x.path === seg[0])) return { view: 'pg:' + seg[0], rest: seg.slice(1).join('/') };
  if (seg[0] === 'open' && seg[1] && seg[2]) return { view: 'open', up: seg[1], dev: seg[2], mode: seg[3] || '' };
  return { view: 'devices', folder: seg[0] === 'resources' && seg[1] === 'f' ? seg[2] || null : null };
}
// Apply an address: from Back/Forward, or once at start (fresh: reopen a session that was open before reload).
export function applyRoute(fresh = false, r = parseRoute()) {
  routing = true;
  try {
    if (r.view === 'open') {
      const key = `s:${r.up}:${r.dev}:${r.mode}`;
      if (state.sessions.has(key)) return go(key);
      const u = state.upstreams.find((x) => x.id === r.up), list = state.devices.get(r.up);
      const d = Array.isArray(list) && list.find((x) => x.id === r.dev);
      if (fresh && u && d) { routing = false; return openSession(u, d, r.mode); }
      state.folder = null; return go('devices');
    }
    if (r.view === 'security') state.setTab = r.tab;
    if (r.view.startsWith('pg:')) state.pageRest = r.rest || '';
    if (r.view === 'devices') state.folder = r.folder;
    state.view = r.view; renderShell();
    if (r.view === 'security') loadSecurity();
    if (r.view === 'admin') loadAdmin();
    if (r.view.startsWith('pg:')) mountPage();
  } finally { routing = false; syncUrlReplace(); }
}
const syncUrlReplace = () => { if (state.me && location.pathname !== urlOf()) history.replaceState(null, '', urlOf()); };
addEventListener('popstate', () => { if (state.me && !state.me.enrolling) applyRoute(); });
export function go(view) { if (view === 'devices' && state.view === 'devices') state.folder = null; if (view.startsWith('pg:') && view !== state.view) state.pageRest = ''; if (!view.startsWith('pg:')) unmountPage(); state.view = view; renderShell(); if (view === 'security') loadSecurity(); if (view === 'admin') loadAdmin(); if (view.startsWith('pg:')) mountPage(); }
