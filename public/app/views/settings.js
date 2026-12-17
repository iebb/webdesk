// Settings: account, appearance, devices.
import { LANGS, lang, setLang, t } from '../../i18n/index.js';
import { api } from '../core/api.js';
import { addPasskey, setPassword } from './auth-screens.js';
import { $, h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { go, syncUrl } from '../core/router.js';
import { loadAgents, loadAsst } from './settings-ai.js';
import { renderShell } from './shell.js';
import { logout } from '../core/signout.js';
import { keysTab } from './ssh-keys.js';
import { state } from '../core/state.js';
import { THEMES, applyTheme } from '../core/theme.js';
import { toast } from '../core/ui.js';
import { passkeyErr, passkeysSupported } from '../core/webauthn.js';

export const when = (ts) => (ts ? new Date(ts).toLocaleDateString(lang(), { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
// One page, four tabs: who you are (sign-in), how it looks, your SSH keys, and AI/agent access.
export const SET_TABS = [['account', 'shield'], ['appearance', 'palette'], ['keys', 'key'], ['ai', 'agent']];
export function openSettings(tab) { state.setTab = tab; if (state.view === 'security') loadSecurity(); else go('security'); }
export async function loadSecurity() {
  const el = $('#security'); if (!el) return;
  const tab = SET_TABS.some(([x]) => x === state.setTab) ? state.setTab : 'account';
  const tabs = h('div', { class: 'acts settabs', role: 'tablist' }, SET_TABS.map(([id, ic]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === tab), class: 'btn sm' + (id === tab ? ' on' : ''), onclick: () => { state.setTab = id; loadSecurity(); } }, icon(ic), h('span', {}, t('set.' + id)))));
  const body = h('div', { class: 'cards' }, h('div', { class: 'skeleton', style: 'height:120px' }));
  el.replaceChildren(h('div', { class: 'settings' }, tabs, body));
  syncUrl();
  if (tab === 'account') return accountTab(body);
  if (tab === 'appearance') return body.replaceChildren(appearanceCard());
  if (tab === 'keys') return keysTab(body);
  body.replaceChildren(
    h('div', { class: 'card', id: 'asstcard' }, h('h3', {}, t('asst.title')), h('div', { class: 'skeleton', style: 'height:60px' })),
    h('div', { class: 'card', id: 'agentcard' }, h('h3', {}, t('agents.title')), h('div', { class: 'skeleton', style: 'height:60px' })));
  loadAsst(); loadAgents();
}
async function accountTab(body) {
  let a;
  try { a = await api('account'); } catch (e) { body.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
  const guard = async (fn) => { try { await fn(); loadSecurity(); } catch (e) { toast(e.data?.reauth ? e.message : e.data?.error || passkeyErr(e), true); } };
  body.replaceChildren(
    !a.fresh && h('div', { class: 'card', style: 'border-color:color-mix(in srgb,var(--warn) 45%,transparent)' }, h('b', {}, t('sec.freshTitle')), h('p', { class: 'desc', style: 'margin:4px 0 0' }, t('sec.freshDesc'))),
    h('div', { class: 'card' }, h('h3', {}, t('sec.passkeys')), h('p', { class: 'desc' }, t('sec.passkeysDesc')),
      a.passkeys.map((k) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('key')), h('div', { class: 'grow' }, h('b', {}, k.name), h('span', {}, t('sec.passkeyMeta', { added: when(k.createdAt), used: when(k.lastUsed) }) + (k.synced ? ' · ' + t('sec.synced') : ''))),
        h('div', { class: 'acts' }, h('button', { class: 'btn ghost iconbtn', title: t('common.remove'), onclick: () => confirm(t('sec.removeConfirm', { name: k.name })) && guard(() => api(`account/passkeys/${encodeURIComponent(k.id)}`, { method: 'DELETE' })) }, icon('trash'))))),
      h('div', { class: 'row' }, h('button', { class: 'btn primary sm', disabled: !passkeysSupported(), onclick: () => guard(async () => { await addPasskey(); toast(t('sec.passkeyAdded')); }) }, icon('plus'), t('passkey.add')))),
    (a.ext.length > 0 || a.extAvailable.length > 0) && h('div', { class: 'card' }, h('h3', {}, t('sec.ext')), h('p', { class: 'desc' }, t('sec.extDesc')),
      a.ext.map((x) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('key')), h('div', { class: 'grow' }, h('b', {}, `${x.name} · ${x.label}`), h('span', {}, t('sec.googleMeta', { linked: when(x.linkedAt), used: when(x.lastUsed) }))),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm danger', onclick: () => confirm(t('sec.unlinkConfirm', { email: x.label })) && guard(() => api(`account/ext/${encodeURIComponent(x.provider)}/${encodeURIComponent(x.subject)}`, { method: 'DELETE' })) }, t('sec.unlink'))))),
      a.extAvailable.filter((d) => !a.ext.some((x) => x.provider === d.key && x.label === d.identity)).map((d) => h('div', { class: 'row' }, h('div', { class: 'grow' }, h('b', {}, d.name), h('span', {}, d.identity)),
        h('button', { class: 'btn sm', disabled: !a.fresh, onclick: () => guard(() => api(`account/ext/${encodeURIComponent(d.key)}`, { method: 'POST', body: {} })) }, t('sec.extLink'))))),
    h('div', { class: 'card' }, h('h3', {}, t('sec.google')), h('p', { class: 'desc' }, a.googleAvailable ? t('sec.googleOn') : t('sec.googleOff')),
      a.google.map((g) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('google')), h('div', { class: 'grow' }, h('b', {}, g.email), h('span', {}, t('sec.googleMeta', { linked: when(g.linkedAt), used: when(g.lastUsed) }))),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm danger', onclick: () => confirm(t('sec.unlinkConfirm', { email: g.email })) && guard(() => api(`account/google/${encodeURIComponent(g.sub)}`, { method: 'DELETE' })) }, t('sec.unlink'))))),
      a.googleAvailable && h('div', { class: 'row' }, h('button', { class: 'btn sm', disabled: !a.fresh, onclick: () => { location.href = '/auth/google?mode=link'; } }, icon('google'), t('google.link')))),
    h('div', { class: 'card' }, h('h3', {}, t('sec.password')), h('p', { class: 'desc' }, t('sec.passwordDesc')),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, h('b', {}, a.password ? t('common.on') : t('common.off'))),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm', onclick: () => setPassword().then((ok) => ok && loadSecurity()) }, a.password ? t('sec.change') : t('sec.setUp')),
          a.password && h('button', { class: 'btn sm danger', onclick: () => confirm(t('sec.pwOffConfirm')) && guard(() => api('account/password', { method: 'DELETE' })) }, t('common.turnOff'))))),
    computerCard(),
    h('div', { class: 'card', id: 'devcard' }, h('h3', {}, t('trust.title')), h('div', { class: 'skeleton', style: 'height:50px' })),
    h('div', { class: 'card' }, h('h3', {}, t('sec.sessions')), h('p', { class: 'desc' }, t('sec.sessionsDesc')),
      h('button', { class: 'btn sm danger', onclick: () => logout(true) }, t('sec.signOutAll'))));
  loadDevices();
}
export async function switchToShared() {
  if (!confirm(t('me.switchConfirm'))) return;
  await api('session/mode', { method: 'POST', body: { publicMode: true } }); state.me.publicMode = true;
  for (const x of [...state.sessions.values()]) x.close(); renderShell(); toast(t('me.switched'));
}
function computerCard() {
  const shared = state.me.publicMode;
  return h('div', { class: 'card' }, h('h3', {}, t('pc.title')), h('p', { class: 'desc' }, shared ? t('pc.sharedDesc') : t('pc.ownDesc')),
    h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon(shared ? 'users' : 'laptop')), h('div', { class: 'grow' }, h('b', {}, shared ? t('pc.shared') : t('pc.own'))),
      !shared && h('div', { class: 'acts' }, h('button', { class: 'btn sm', onclick: switchToShared }, t('pc.switch')))));
}
function appearanceCard() {
  return h('div', { class: 'card' }, h('h3', {}, t('sec.appearance')), h('p', { class: 'desc' }, t('sec.appearanceDesc')),
    h('div', { class: 'themes' }, THEMES.map(([id, label, panel, bg, accent]) => h('button', { type: 'button', class: 'theme' + ((state.prefs?.theme || 'system') === id ? ' on' : ''),
      onclick: async () => { applyTheme(id); state.prefs = await api('prefs', { method: 'PUT', body: { theme: id } }); loadSecurity(); } },
      h('div', { class: 'sw', style: `--sw-accent:${accent}` }, h('i', { style: `background:${id === 'system' ? 'linear-gradient(135deg,#161a23 50%,#ffffff 50%)' : panel}` }), h('i', { style: `background:${id === 'system' ? 'linear-gradient(135deg,#0b0d12 50%,#f3f5f9 50%)' : bg}` })), h('b', {}, t('theme.' + id))))),
    h('label', { class: 'field', style: 'margin:14px 0 0;max-width:260px' }, t('sec.language'),
      h('select', { name: 'lang', onchange: async (e) => { const v = e.target.value; setLang(v); state.prefs = await api('prefs', { method: 'PUT', body: { lang: v } }); renderShell(); loadSecurity(); } },
        LANGS.map(([code, name]) => h('option', { value: code, selected: (state.prefs?.lang || 'auto') === code }, code === 'auto' ? t('lang.auto') : name)))));
}

async function loadDevices() {
  const card = $('#devcard'); if (!card) return;
  let list; try { list = await api('devices'); } catch (e) { card.replaceChildren(h('h3', {}, t('trust.title')), h('p', { class: 'desc' }, e.message)); return; }
  const when = (x) => new Date(x).toLocaleDateString(lang());
  card.replaceChildren(h('h3', {}, t('trust.title')), h('p', { class: 'desc' }, t('trust.desc')),
    ...(list.length ? list.map((d) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('laptop')),
      h('div', { class: 'grow' }, h('b', {}, d.label, d.current && ' ', d.current && h('span', { class: 'chip ok' }, t('trust.this'))), h('span', {}, t('trust.meta', { added: when(d.created), used: when(d.lastUsed), until: when(d.expires) }))),
      h('div', { class: 'racts always' }, h('button', { class: 'icon-act danger', title: t('trust.forget'), onclick: async () => { if (!confirm(t('trust.forgetConfirm', { name: d.label }))) return; await api(`devices/${d.id}`, { method: 'DELETE' }); loadDevices(); } }, icon('trash')))))
      : [h('p', { class: 'muted small' }, t('trust.none'))]));
}
