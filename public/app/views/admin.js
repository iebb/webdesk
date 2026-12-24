// Admin: users, updates, add-ons, plugins, session policy, the address for app previews.
import { lang, t } from '../../i18n/index.js';
import { api } from '../core/api.js';
import { fieldInput } from './connection-form.js';
import { loadUpstreams } from './devices.js';
import { $, h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { renderShell } from './shell.js';
import { state } from '../core/state.js';
import { copy, dialog, toast } from '../core/ui.js';

// Updates: the host updater builds a newer version of the configured repository and restarts.
function updatesBody(u) {
  const refresh = async () => { const el = $('#updates'); if (el) { try { el.replaceChildren(...updatesBody(await api('admin/updates', { bg: true }))); } catch { /* restarting */ } } };
  const busy = ['queued', 'running'].includes(u.state);
  if (busy) setTimeout(async () => { try { await refresh(); } catch {} }, 3000);
  if (u.state === 'done' && u.current && u.message && !u.message.includes(u.current)) setTimeout(() => location.reload(), 1500); // new version is up
  if (!u.enabled) return [h('h3', {}, t('upd.title')), h('p', { class: 'desc' }, t('upd.off', { v: u.current }))];
  return [h('h3', {}, t('upd.title')),
    h('div', { class: 'row' }, h('div', { class: 'grow' }, h('b', {}, t('upd.running', { v: u.current })),
      h('span', {}, u.latest ? (u.upToDate ? t('upd.upToDate') : t('upd.available', { v: u.latest, n: u.changes.length })) : t('upd.unknown'), u.checked ? ' · ' + t('upd.checked', { when: new Date(u.checked).toLocaleString(lang()) }) : '')),
      h('div', { class: 'racts always' }, !busy && u.latest && !u.upToDate && h('button', { class: 'btn sm primary', onclick: async () => {
        if (!confirm(t('upd.confirm', { v: u.latest }))) return;
        try { $('#updates').replaceChildren(...updatesBody(await api('admin/updates', { method: 'POST', body: { ref: 'latest' } }))); } catch (e) { toast(e.message, true); }
      } }, t('upd.go')), busy && h('span', { class: 'chip warn' }, t('upd.busy')))),
    (u.state === 'error' || u.state === 'done' || busy) && u.message && h('p', { class: 'small ' + (u.state === 'error' ? 'err' : 'muted') }, u.message),
    !u.upToDate && u.changes.length > 0 && h('details', {}, h('summary', {}, t('upd.changes', { n: u.changes.length })), h('div', { class: 'audit' }, u.changes.map((c) => h('div', { class: 'row' }, h('span', { class: 'mono muted' }, c.id), h('div', { class: 'grow' }, h('span', {}, c.subject)))))),
    busy && u.log.length > 0 && h('pre', { class: 'codeline', style: 'max-height:140px;overflow:auto;white-space:pre-wrap' }, u.log.join('\n')),
    h('p', { class: 'muted small' }, t('upd.note'))];
}

// Add-ons: agent CLIs and Chromium are downloaded on first use, or here.
function addonsBody(ad) {
  if (ad.items.some((x) => x.busy)) setTimeout(async () => { const el = $('#addons'); if (el) { try { el.replaceChildren(...addonsBody(await api('admin/addons', { bg: true }))); } catch {} } }, 2000);
  const act = async (id, what) => { await api(`admin/addons/${id}/${what}`, { method: 'POST', body: {} }); $('#addons').replaceChildren(...addonsBody(await api('admin/addons'))); };
  return [h('h3', {}, t('addons.title')), h('p', { class: 'desc' }, t('addons.desc')),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: ad.autoInstall, onchange: async (e) => { await api('admin/addons', { method: 'PUT', body: { autoInstall: e.target.checked } }); } }), t('addons.auto')),
    ...ad.items.map((x) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon(x.id === 'chromium' ? 'monitor' : 'agent')),
      h('div', { class: 'grow' }, h('b', {}, x.label), h('span', {}, x.busy ? (x.log.slice(-1)[0] || t('addons.working')) : x.error ? x.error : x.system ? t('addons.system') : x.installed ? t('addons.installed') : t('addons.notInstalled', { size: x.size }))),
      h('div', { class: 'racts always' }, x.busy ? h('span', { class: 'chip' }, t('addons.working'))
        : x.system ? null
        : x.installed ? h('button', { class: 'icon-act danger', title: t('common.remove'), onclick: () => confirm(t('addons.removeConfirm', { name: x.label })) && act(x.id, 'remove') }, icon('trash'))
        : h('button', { class: 'btn sm', onclick: () => act(x.id, 'install') }, t('addons.install')))))];
}

// Admin → Sessions: how long sign-ins last on shared computers and on people's own devices.
async function loadSessionPolicy() {
  const card = $('#sesscard'); if (!card) return;
  let p; try { p = await api('admin/sessions'); } catch (e) { card.replaceChildren(h('h3', {}, t('sess2.title')), h('p', { class: 'desc' }, e.message)); return; }
  const num = (name, label, min, max) => h('label', { class: 'field', style: 'margin:0;max-width:200px' }, label, h('input', { type: 'number', name, min, max, step: 'any', value: p[name], required: true }));
  card.replaceChildren(h('h3', {}, t('sess2.title')), h('p', { class: 'desc' }, t('sess2.desc')),
    h('form', { onsubmit: async (e) => {
      e.preventDefault(); const f = new FormData(e.target);
      try { await api('admin/sessions', { method: 'PUT', body: Object.fromEntries([...f].map(([k, v]) => [k, Number(v)])) }); toast(t('common.saved')); loadSessionPolicy(); } catch (x) { toast(x.message, true); }
    } },
      h('div', { class: 'sublabel' }, t('sess2.shared')),
      h('div', { class: 'row', style: 'border:0;gap:12px;flex-wrap:wrap' }, num('sharedIdleMin', t('sess2.idleMin'), 1, 1440), num('sharedMaxHours', t('sess2.maxHours'), 1, 72)),
      h('div', { class: 'sublabel' }, t('sess2.own')),
      h('div', { class: 'row', style: 'border:0;gap:12px;flex-wrap:wrap' }, num('ownIdleHours', t('sess2.idleHours'), 1, 2160), num('ownMaxDays', t('sess2.maxDays'), 1, 365)),
      h('p', { class: 'muted small' }, t('sess2.note')),
      h('button', { class: 'btn sm primary', type: 'submit' }, t('common.save'))));
}
// Admin → App previews: the wildcard address they live at, and whether it leads here.
async function loadPreviews(checkNow = false) {
  const card = $('#prevcard'); if (!card) return;
  let p; try { p = await api('admin/previews'); } catch (e) { card.replaceChildren(h('h3', {}, t('prev.title')), h('p', { class: 'desc' }, e.message)); return; }
  const result = h('p', { class: 'small', role: 'status' });
  const check = async () => {
    result.className = 'small muted'; result.textContent = t('common.loading');
    try { const r = await api('admin/previews/check', { method: 'POST', body: {} }); result.className = 'small ' + (r.ok ? 'ok-text' : 'err'); result.textContent = r.ok ? t('prev.ok') : `${t({ dns: 'prev.dns', cert: 'prev.cert', connect: 'prev.connect', other: 'prev.other' }[r.problem])} (${r.detail})`; }
    catch (e) { result.className = 'small err'; result.textContent = e.message; }
  };
  card.replaceChildren(h('h3', {}, t('prev.title')), h('p', { class: 'desc' }, t('prev.desc')),
    p.needsPublicUrl ? h('p', { class: 'small warn-text' }, t('prev.needsUrl')) : h('form', { onsubmit: async (e) => {
      e.preventDefault();
      try { await api('admin/previews', { method: 'PUT', body: { address: new FormData(e.target).get('address') } }); toast(t('common.saved')); loadPreviews(true); loadUpstreams(); } catch (x) { result.className = 'small err'; result.textContent = x.message; }
    } },
      h('label', { class: 'field' }, t('prev.address'), h('input', { name: 'address', value: p.address, placeholder: 'https://*.preview.example.com', readonly: p.fromEnv, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' })),
      h('p', { class: 'muted small' }, t(p.fromEnv ? 'prev.env' : 'prev.off')), result,
      h('div', { class: 'acts' }, !p.fromEnv && h('button', { class: 'btn sm primary', type: 'submit' }, t('common.save')), p.on && h('button', { class: 'btn sm', type: 'button', onclick: check }, t('prev.check')))));
  if (checkNow && p.on) check();
}
export async function loadAdmin() {
  const el = $('#admin'); if (!el) return;
  let users, st, pls, ai, ad, up;
  try { [users, st, pls, ai, ad, up] = await Promise.all([api('admin/users'), api('admin/settings'), api('admin/plugins'), api('admin/assistant'), api('admin/addons'), api('admin/updates')]); } catch (e) { el.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
  const methods = (m) => [m.passkeys && (m.passkeys > 1 ? t('admin.passkeysMany', { n: m.passkeys }) : t('admin.passkeysOne', { n: m.passkeys })), m.google && 'Google', m.password && t('admin.password')].filter(Boolean).join(' · ') || t('admin.noMethod');
  el.replaceChildren(h('div', { class: 'cards' },
    h('div', { class: 'card' }, h('h3', {}, t('admin.users')), h('p', { class: 'desc' }, t('admin.usersDesc')),
      users.map((u) => h('div', { class: 'row' }, h('div', { class: 'avatar' }, u.name.slice(0, 1).toUpperCase()), h('div', { class: 'grow' }, h('b', {}, u.name, ' ', u.role === 'admin' && h('span', { class: 'chip' }, t('admin.admin'))), h('span', {}, methods(u.methods))),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm', title: t('admin.recoveryTitle'), onclick: () => invite(u.name, u.role, true) }, t('admin.recovery')),
          u.name !== state.me.user && h('button', { class: 'btn sm danger', onclick: async () => { if (confirm(t('admin.removeConfirm', { name: u.name }))) { await api(`admin/users/${encodeURIComponent(u.name)}`, { method: 'DELETE' }); loadAdmin(); } } }, t('common.remove'))))),
      h('div', { class: 'row' }, h('button', { class: 'btn primary sm', onclick: () => invite() }, icon('plus'), t('admin.invite')))),
    h('div', { class: 'card' }, h('h3', {}, t('admin.google')), h('p', { class: 'desc' }, t('admin.googleDesc')),
      h('div', { class: 'linkbox' }, h('input', { readonly: true, value: st.redirectUri, 'aria-label': t('admin.google') }), h('button', { class: 'btn sm', onclick: () => copy(st.redirectUri) }, t('common.copy'))),
      st.googleFromEnv ? h('p', { class: 'desc', style: 'margin-top:12px' }, t('admin.googleEnv')) :
        h('form', { onsubmit: async (e) => { e.preventDefault(); const f = new FormData(e.target); try { await api('admin/settings', { method: 'PUT', body: { googleClientId: f.get('id'), googleClientSecret: f.get('secret') } }); toast(t('admin.googleSaved')); state.methods.google = !!f.get('id'); loadAdmin(); } catch (x) { toast(x.message, true); } } },
          h('label', { class: 'field' }, t('admin.clientId'), h('input', { name: 'id', value: st.googleClientId, autocomplete: 'off', spellcheck: 'false' })),
          h('label', { class: 'field' }, t('admin.clientSecret'), h('input', { name: 'secret', type: 'password', placeholder: st.googleSecretSet ? t('admin.secretSaved') : '', autocomplete: 'off' })),
          h('button', { class: 'btn primary sm', type: 'submit' }, t('common.save')))),
    h('div', { class: 'card' }, h('h3', {}, t('chat.adminTitle')), h('p', { class: 'desc' }, t('chat.adminDesc')),
      h('form', { onsubmit: async (e) => { e.preventDefault(); const f = new FormData(e.target); try { await api('admin/assistant', { method: 'PUT', body: { enabled: f.get('enabled') === 'on', model: f.get('model'), effort: f.get('effort'), apiKey: f.get('key'), baseURL: f.get('baseURL') || '' } }); state.assistant = await api('assistant'); toast(t('common.saved')); renderShell(); loadAdmin(); } catch (x) { toast(x.message, true); } } },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'enabled', checked: ai.enabled || !ai.configured }), t('chat.enable')),
        h('label', { class: 'field' }, t('asst.baseUrl'), h('input', { name: 'baseURL', type: 'url', value: ai.baseURL || '', placeholder: 'https://api.anthropic.com', autocomplete: 'off' })),
        h('label', { class: 'field' }, t('chat.apiKey'), h('input', { name: 'key', type: 'password', autocomplete: 'off', placeholder: ai.configured ? (ai.keyFromEnv ? t('chat.keyEnv') : t('chat.keySaved')) : 'sk-ant-…' })),
        h('div', { class: 'two' },
          h('label', { class: 'field' }, t('chat.model'), h('select', { name: 'model' }, ai.models.map((m) => h('option', { value: m, selected: m === ai.model }, m)))),
          h('label', { class: 'field' }, t('chat.effort'), h('select', { name: 'effort' }, ai.efforts.map((x) => h('option', { value: x, selected: x === ai.effort }, x))))),
        h('button', { class: 'btn primary sm', type: 'submit' }, t('common.save')))),
    h('div', { class: 'card', id: 'sesscard' }, h('h3', {}, t('sess2.title')), h('div', { class: 'skeleton', style: 'height:60px' })),
    h('div', { class: 'card', id: 'prevcard' }, h('h3', {}, t('prev.title')), h('div', { class: 'skeleton', style: 'height:60px' })),
    h('div', { class: 'card', id: 'updates' }, updatesBody(up)),
    h('div', { class: 'card', id: 'addons' }, addonsBody(ad)),
    h('div', { class: 'card' }, h('h3', {}, t('admin.plugins')), h('p', { class: 'desc' }, t('admin.pluginsDesc')),
      pls.map((p) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('plug')),
        h('div', { class: 'grow' }, h('b', {}, p.name, ' ', h('span', { class: 'muted small' }, p.version), ' ', !p.builtin && h('span', { class: 'chip' }, t('admin.external')), p.error && h('span', { class: 'chip warn' }, t('admin.failed'))),
          h('span', {}, p.error || [p.description, p.protocols.length && t('admin.protocols', { list: p.protocols.join(', ') }), p.license].filter(Boolean).join(' · '))),
        h('div', { class: 'acts' },
          p.settings && h('button', { class: 'btn sm', onclick: () => pluginSettings(p) }, t('admin.settings')),
          !p.error && h('button', { class: 'btn sm' + (p.enabled ? ' danger' : ''), onclick: async () => { if (p.enabled && !confirm(t('admin.pluginOffConfirm', { name: p.name }))) return; await api(`admin/plugins/${p.id}`, { method: 'PUT', body: { enabled: !p.enabled } }); state.kinds = await api('kinds'); loadAdmin(); } }, p.enabled ? t('common.turnOff') : t('common.turnOn'))))))));
  loadSessionPolicy(); loadPreviews();
}
function pluginSettings(p) {
  dialog(t('admin.pluginSettings', { name: p.name }), p.settings.map((f) => fieldInput(f, p.values?.[f.key], p.secretsSet.includes(f.key))),
    { onSubmit: async (fd) => { const values = {}; for (const f of p.settings) values[f.key] = f.type === 'checkbox' ? fd.get('f_' + f.key) === 'on' : fd.get('f_' + f.key) ?? ''; await api(`admin/plugins/${p.id}`, { method: 'PUT', body: { values } }); toast(t('common.saved')); loadAdmin(); } });
}
function invite(name = '', role = 'user', recover = false) {
  dialog(recover ? t('admin.recoveryFor', { name }) : t('admin.inviteTitle'), [
    h('label', { class: 'field' }, t('admin.userName'), h('input', { name: 'name', value: name, required: true, readonly: recover, autocomplete: 'off', spellcheck: 'false', placeholder: t('admin.userPh') })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'admin', checked: role === 'admin' }), t('admin.adminCheck')),
  ], { submit: t('admin.createLink'), onSubmit: async (fd) => {
    const r = await api('admin/users', { method: 'POST', body: { name: fd.get('name'), role: fd.get('admin') === 'on' ? 'admin' : 'user', recover } });
    setTimeout(() => dialog(t('admin.inviteLink'), [h('p', { class: 'muted' }, t('admin.sendThis', { name: fd.get('name'), hours: r.expiresInHours })),
      h('div', { class: 'linkbox' }, h('input', { readonly: true, value: r.link, 'aria-label': t('admin.inviteLink') }), h('button', { type: 'button', class: 'btn sm', onclick: () => copy(r.link) }, t('common.copy')))], { cancel: t('common.done') }), 0);
    loadAdmin();
  } });
}
