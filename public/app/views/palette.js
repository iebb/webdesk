// Command palette (Cmd/Ctrl+K).
import { t } from '../../i18n/index.js';
import { chat, toggleChat } from './chat.js';
import { pickKind } from './connection-form.js';
import { loadUpstreams } from './devices.js';
import { $, h } from '../core/dom.js';
import { P, icon } from '../core/icons.js';
import { importSessions } from './import-sessions.js';
import { kindOf, platformOf } from '../core/kinds.js';
import { folderPath, newFolder, orgKey } from './organizer.js';
import { pageLabel } from '../core/plugin-pages.js';
import { go } from '../core/router.js';
import { openSession } from '../session/session.js';
import { SET_TABS, openSettings, switchToShared } from './settings.js';
import { logout } from '../core/signout.js';
import { generateKeyDialog } from './ssh-keys.js';
import { activeSession, state } from '../core/state.js';
import { themeList, themeName } from '../core/theme.js';
import { saveLook } from './appearance.js';
import { toast } from '../core/ui.js';

// One search box for everything: resources and each of their actions, open sessions, folders, pages,
// settings tabs and commands. Recently used entries come first (remembered only on your own device).
const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const PAL_KEY = MAC ? '⌘K' : 'Ctrl+K';
const RECENT_KEY = 'webdesk.palette.recent';
const recentIds = () => { if (state.me?.publicMode) return []; try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]').slice(0, 8); } catch { return []; } };
const remember = (id) => { if (state.me?.publicMode) return; try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recentIds().filter((x) => x !== id)].slice(0, 8))); } catch {} };

function paletteItems() {
  const out = [];
  const add = (id, group, ic, label, sub, run, words = '') => out.push({ id, group, ic, label, sub, run, hay: `${label} ${sub || ''} ${words}`.toLowerCase() });
  for (const [key, s] of state.sessions) add('sess:' + key, t('pal.gOpen'), 'play', s.title, t('pal.switchTo'), () => go(key));
  for (const [key, s] of state.sessions) add('resess:' + key, t('pal.gCommands'), 'refresh', `${t('sess.reconnect')}: ${s.title}`, '', () => s.reconnect());
  for (const u of state.upstreams) {
    const list = state.devices.get(u.id);
    if (!Array.isArray(list)) continue;
    const k = kindOf(u.kind) || {};
    const all = k.actions || [{ id: 'desktop', label: t('dev.connect'), icon: 'monitor' }];
    for (const d of list) {
      const acts = d.actions ? all.filter((x) => d.actions.includes(x.id)) : all;
      const [, ic, plat] = platformOf(u, d);
      const off = d.online === false ? ' · ' + t('dev.offline') : '';
      acts.forEach((a, i) => add(`dev:${u.id}:${d.id}:${a.id}`, t('pal.gResources'), i ? (P[a.icon] ? a.icon : 'monitor') : k.icon || ic,
        i ? `${d.name} · ${a.label}` : d.name, `${plat} · ${d.address || u.name}${off}`, () => openSession(u, d, a.id), `${u.kind} ${a.id} ${state.org.memos[orgKey(u, d)] || ''}`));
    }
  }
  for (const f of state.org.folders) add('folder:' + f.id, t('pal.gFolders'), 'folder', folderPath(f), t('pal.folder'), () => { state.folder = f.id; state.query = ''; go('devices'); });
  const page = (view, ic, label, extra) => add('page:' + view + (extra || ''), t('pal.gPages'), ic, label, t('pal.page'), () => (extra ? openSettings(extra) : (view === 'devices' && (state.folder = null), go(view))));
  page('devices', 'devices', t('nav.devices'));
  page('connections', 'links', t('nav.connections'));
  for (const [tab, ic] of SET_TABS) page('security', ic, `${t('nav.settings')} › ${t('set.' + tab)}`, tab);
  if (state.me.role === 'admin') page('admin', 'users', t('nav.admin'));
  for (const pg of state.pages) add('page:pg:' + pg.path, t('pal.gPages'), pg.icon || 'plug', pageLabel(pg), t('pal.page'), () => go('pg:' + pg.path));
  const cmd = (id, ic, label, run, words) => add('cmd:' + id, t('pal.gCommands'), ic, label, '', run, words);
  for (const x of activeSession()?.tools || []) cmd('tool:' + x.id, x.icon, x.label, x.run);
  cmd('add', 'plus', t('conn.add'), () => { go('connections'); pickKind(); }, 'new connection host server');
  cmd('import', 'folder', t('imp.button'), () => { go('connections'); importSessions(); }, 'termius ssh_config putty');
  cmd('newfolder', 'folder', t('org.newFolder'), () => { go('devices'); newFolder(state.folder); });
  cmd('refresh', 'refresh', t('pal.refresh'), () => loadUpstreams(), 'reload');
  if (state.assistant?.enabled) cmd('chat', 'agent', chat.open ? t('pal.chatClose') : t('pal.chatOpen'), () => toggleChat(), 'claude ai');
  if (!state.me.publicMode) cmd('keys', 'key', t('keys.generate') + ' · ' + t('set.keys'), () => { openSettings('keys'); setTimeout(generateKeyDialog, 50); }, 'ssh ed25519');
  for (const th of themeList()) cmd('theme:' + th.id, 'palette', t('pal.theme', { name: themeName(th) }), () => saveLook({ mode: 'fixed', theme: th.id }), 'theme appearance dark light color');
  cmd('themes', 'palette', t('look.themes') + ' · ' + t('nav.settings'), () => openSettings('appearance'), 'theme appearance customize colors');
  if (!state.me.publicMode) cmd('shared', 'users', t('pc.switch'), switchToShared, 'public computer');
  cmd('signout', 'logout', t('me.signOut'), () => logout(false), 'logout');
  return out;
}

// Matching: every query word must appear; words at a word start score higher than mid-word, and a
// plain subsequence (e.g. "bsrv" for "build server") counts as a weak match.
function palScore(hay, q) {
  let score = 0;
  for (const w of q.split(/\s+/).filter(Boolean)) {
    const i = hay.indexOf(w);
    if (i === 0) score += 30; else if (i > 0) score += /[\s·/›:@._-]/.test(hay[i - 1]) ? 20 : 8;
    else { let j = 0; for (const c of hay) if (c === w[j]) j++; if (j < w.length) return -1; score += 2; }
  }
  return score;
}

let palette = null;
export function openPalette() {
  if (!state.me || state.me.enrolling) return;
  if (palette) { palette.input.focus(); palette.input.select(); return; }
  const items = paletteItems(), recents = recentIds();
  const input = h('input', { type: 'text', class: 'pal-in', placeholder: t('pal.placeholder'), autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal-list', 'aria-autocomplete': 'list' });
  const listEl = h('div', { class: 'pal-list', id: 'pal-list', role: 'listbox' });
  const foot = h('div', { class: 'pal-foot' }, h('span', {}, h('kbd', {}, '↑↓'), ' ', t('pal.move')), h('span', {}, h('kbd', {}, '↵'), ' ', t('pal.run')), h('span', {}, h('kbd', {}, 'Esc'), ' ', t('pal.close')));
  const box = h('div', { class: 'pal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('pal.title') }, h('div', { class: 'pal-top' }, icon('search'), input, h('kbd', {}, PAL_KEY)), listEl, foot);
  const back = h('div', { class: 'pal-back', onpointerdown: (e) => { if (e.target === back) close(); } }, box);
  const prevFocus = document.activeElement;
  let shown = [], active = 0;
  const close = () => { if (!palette) return; back.remove(); palette = null; prevFocus?.focus?.(); };
  const run = (it) => { if (!it) return; remember(it.id); close(); Promise.resolve().then(it.run).catch((e) => toast(e.message, true)); };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) {
      const rec = recents.map((id) => items.find((x) => x.id === id)).filter(Boolean).map((x) => ({ ...x, group: t('pal.gRecent') }));
      const seen = new Set(rec.map((x) => x.id));
      shown = [...rec, ...items.filter((x) => !seen.has(x.id) && !x.id.startsWith('cmd:theme:'))].slice(0, 60);
    } else {
      shown = items.map((x, i) => ({ x, s: palScore(x.hay, q) + (recents.includes(x.id) ? 5 : 0) - i / 1e4 })).filter((r) => r.s >= 0).sort((a, b) => b.s - a.s).slice(0, 60).map((r) => r.x);
    }
    active = Math.min(active, Math.max(0, shown.length - 1));
    let group = null;
    listEl.replaceChildren(...(shown.length ? shown.flatMap((it, i) => {
      const head = !q && it.group !== group ? (group = it.group, [h('div', { class: 'pal-group', role: 'presentation' }, it.group)]) : [];
      return [...head, h('div', { class: 'pal-item' + (i === active ? ' on' : ''), id: 'pal-' + i, role: 'option', 'aria-selected': String(i === active),
        onpointermove: () => { if (active !== i) { active = i; mark(); } }, onclick: () => run(it) },
        h('span', { class: 'pal-ic' }, icon(it.ic)), h('span', { class: 'pal-label' }, it.label), it.sub && h('span', { class: 'pal-sub' }, it.sub),
        q && h('span', { class: 'pal-kind' }, it.group))];
    }) : [h('div', { class: 'pal-empty' }, t('pal.none'))]));
    mark();
  };
  const mark = () => {
    listEl.querySelectorAll('.pal-item').forEach((el) => { const on = el.id === 'pal-' + active; el.classList.toggle('on', on); el.setAttribute('aria-selected', String(on)); });
    input.setAttribute('aria-activedescendant', shown.length ? 'pal-' + active : '');
    $('#pal-' + active)?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { active = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) { e.preventDefault(); active = (active + 1) % Math.max(1, shown.length); mark(); }
    else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) { e.preventDefault(); active = (active - 1 + shown.length) % Math.max(1, shown.length); mark(); }
    else if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); active = Math.max(0, Math.min(shown.length - 1, active + (e.key === 'PageDown' ? 8 : -8))); mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(shown[active]); }
    else if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); close(); }
    else if (e.key === 'Tab') e.preventDefault();
  });
  document.body.append(back);
  palette = { input, close };
  draw();
  input.focus();
}
// ⌘K / Ctrl+K anywhere outside a remote session (there the remote computer gets the keys);
// ⌘⇧K / Ctrl+Shift+K works inside sessions too.
addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== 'k') return;
  if (!state.me || ($('#dlg')?.open && !palette)) return;
  if (activeSession() && !e.shiftKey) return;
  e.preventDefault(); e.stopPropagation();
  if (palette) palette.close(); else openPalette();
}, { capture: true });
