// Add or edit a connection.
import { t } from '../../i18n/index.js';
import { api } from '../core/api.js';
import { qrLogin } from './connections.js';
import { loadUpstreams } from './devices.js';
import { $, h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { byKind, kindDesc, kindOf } from '../core/kinds.js';
import { openSettings } from './settings.js';
import { keyType } from './ssh-keys.js';
import { state } from '../core/state.js';
import { copy, dialog, toast } from '../core/ui.js';

export function pickKind() {
  dialog(t('conn.addTitle'), h('div', { class: 'kindpick' }, [...state.kinds].sort(byKind).map((k) =>
    h('button', { type: 'button', onclick: () => { $('#dlg').close(); setTimeout(() => addUpstream(k.kind), 0); } }, h('div', { class: `kicon ${k.kind}` }, icon(k.icon || 'plug')), h('b', {}, k.label), h('span', {}, kindDesc(k) || '')))), { wide: true });
}

export function fieldInput(f, value, editing, u) {
  const name = 'f_' + f.key;
  if (f.type === 'sshkey') return sshKeyField(f, name, u);
  if (f.type === 'connection') return connectionField(f, name, value, u);
  if (f.type === 'hidden') return null; // rendered by another field (keyRef: the SSH key picker)
  if (f.key === 'passphrase' && f.secret) return null; // part of the SSH key picker (only for a connection's own key)
  if (f.type === 'checkbox') return h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked: !!(value ?? f.default) }), f.label);
  if (f.type === 'select') return h('label', { class: 'field' }, f.label, h('select', { name }, (f.options || []).map((o) => h('option', { value: o.value, selected: (value ?? f.default) === o.value }, o.label))));
  const ph = f.secret && editing ? t('field.unchanged') : '';
  const input = f.type === 'textarea'
    ? h('textarea', { name, placeholder: ph, spellcheck: 'false', required: f.required && !editing })
    : h('input', { name, type: f.type === 'password' ? 'password' : f.type === 'number' ? 'number' : 'text', placeholder: ph || (f.default ?? ''), autocomplete: 'off', spellcheck: 'false', required: f.required && !(f.secret && editing) });
  if (!f.secret && value != null) input.value = value;
  return h('label', { class: 'field' }, f.label + (f.required ? ' *' : ''), input);
}
// Another of the user's connections, such as a jump host. A connection picked by someone else stays as it is.
function connectionField(f, name, value, u) {
  const own = (x) => x.access === 'owner' || (f.need !== 'owner' && x.access === 'manage');
  const list = state.upstreams.filter((x) => x.kind === f.kind && x.id !== u?.id && own(x)), cur = value || '';
  const hidden = h('input', { type: 'hidden', name, value: cur });
  const sel = h('select', { required: f.required, disabled: !!u && u.access !== 'owner', onchange: (e) => { hidden.value = e.target.value; } },
    h('option', { value: '' }, f.required && !list.length ? t('conn.pickNone') : t('conn.pickEmpty')),
    cur && !list.some((x) => x.id === cur) && h('option', { value: cur }, u?.access === 'owner' ? t('conn.pickMissing') : t('conn.pickOwners')),
    list.map((x) => h('option', { value: x.id }, x.name)));
  sel.value = cur;
  return h('label', { class: 'field' }, f.label + (f.required ? ' *' : ''), sel, hidden);
}
// SSH private key on a connection: one picker. A saved key (Settings → SSH keys), a key kept with this
// connection only (upload, paste or generate), or none. Private keys are checked on save and never shown again.
function sshKeyField(f, name, u) {
  let info = u?.config?.keyInfo;
  const isOwner = !u || u.access === 'owner', canEdit = !u || ['owner', 'manage'].includes(u.access);
  const ref = h('input', { type: 'hidden', name: 'f_keyRef', value: u?.config?.keyRef || '' });
  const ta = h('textarea', { name, hidden: true, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'data-gramm': 'false', placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----', class: 'keybox' });
  const status = h('div', { class: 'keystatus' });
  const show = (label, fp, tone = '') => status.replaceChildren(h('span', { class: 'kicon mono' }, icon('key')), h('div', { class: 'grow' }, h('b', {}, label), fp && h('span', { class: /^SHA256:/.test(fp) ? 'mono' : '' }, fp)), tone && h('span', { class: 'chip ' + tone }, tone === 'ok' ? t('key.stored') : t('key.pending')));
  const showInfo = () => (info ? show(`${keyType(info)}${info.generated ? ' · ' + t('key.generated') : ''}${info.encrypted ? ' · ' + t('key.encrypted') : ''}`, info.fingerprint, 'ok') : show(t('key.noneOwn'), t('key.noneOwnHint')));
  showInfo();
  const file = h('input', { type: 'file', hidden: true, accept: '.pem,.key,.ppk,text/plain,application/octet-stream', onchange: async () => {
    const fl = file.files[0]; file.value = '';
    if (!fl) return;
    if (fl.size > 16 * 1024) { toast(t('key.tooLarge'), true); return; }
    const text = await fl.text();
    if (/^(ssh-|ecdsa-|sk-)\S+ AAAA/.test(text.trim())) { toast(t('key.isPublic'), true); return; }
    if (!/PRIVATE KEY-----|^PuTTY-User-Key-File/m.test(text)) { toast(t('key.notKey'), true); return; }
    ta.value = text; ta.hidden = true;
    show(t('key.loaded', { name: fl.name }), t('key.checkedOnSave'), 'warn');
  } });
  const ownBtns = h('div', { class: 'acts' },
    canEdit && h('button', { type: 'button', class: 'btn sm', onclick: () => file.click() }, icon('folder'), t('key.upload')),
    canEdit && h('button', { type: 'button', class: 'btn sm', onclick: () => { ta.hidden = !ta.hidden; if (!ta.hidden) ta.focus(); } }, t('key.paste')),
    u && canEdit && h('button', { type: 'button', class: 'btn sm', onclick: async () => {
      if (info && !confirm(t('key.replaceConfirm'))) return;
      try { const r = await api(`upstreams/${u.id}/x/key-generate`, { method: 'POST', body: {} }); $('#dlg').close(); await loadUpstreams(); setTimeout(() => showPublicKey(r.publicKey, r.keyInfo), 0); } catch (e) { toast(e.message, true); }
    } }, t('key.generate')),
    u && info?.publicKey && h('button', { type: 'button', class: 'btn sm', onclick: () => showPublicKey(info.publicKey, info) }, t('key.showPublic')),
    u && info && canEdit && h('button', { type: 'button', class: 'btn sm danger', onclick: async () => {
      if (!confirm(t('key.removeConfirm'))) return;
      try { await api(`upstreams/${u.id}/x/key-remove`, { method: 'POST', body: {} }); info = null; showInfo(); toast(t('key.removed')); } catch (e) { toast(e.message, true); }
    } }, t('common.remove')));
  const pass = h('label', { class: 'field', style: 'margin:4px 0 0' }, t('keys.passphrase'), h('input', { name: 'f_passphrase', type: 'password', autocomplete: 'off', placeholder: u ? t('field.unchanged') : '' }));
  const ownPanel = h('div', { class: 'keyown' }, status, ownBtns, ta, file, canEdit && pass);
  const savedInfo = h('div', { class: 'keystatus' });
  const sel = h('select', { disabled: !isOwner, 'aria-label': f.label });
  const opts = (keys) => {
    const cur = ref.value;
    sel.replaceChildren(
      h('optgroup', { label: t('key.savedGroup') }, keys.length ? keys.map((k) => h('option', { value: 'k:' + k.id }, `${k.name} · ${keyType(k)}`)) : h('option', { value: '', disabled: true }, t('key.noSaved'))),
      cur && !keys.some((k) => k.id === cur) && h('option', { value: 'k:' + cur }, isOwner ? t('key.missingSaved') : t('key.ownersSaved')),
      h('option', { value: 'own' }, t('key.ownOption')),
      h('option', { value: 'none' }, t('key.noneOption')));
    sel.value = cur ? 'k:' + cur : info ? 'own' : 'none';
    sync();
  };
  const sync = () => {
    const v = sel.value;
    ref.value = v.startsWith('k:') ? v.slice(2) : '';
    ownPanel.hidden = v !== 'own';
    const k = (state.sshKeys || []).find((x) => 'k:' + x.id === v);
    savedInfo.hidden = !v.startsWith('k:');
    if (k) savedInfo.replaceChildren(h('span', { class: 'kicon mono' }, icon('key')), h('div', { class: 'grow' }, h('b', {}, k.name), h('span', { class: 'mono' }, `${keyType(k)} · ${k.fingerprint}`)),
      h('button', { type: 'button', class: 'btn ghost iconbtn', title: t('keys.copyPublic'), onclick: () => copy(k.publicKey) }, icon('copy')));
    else savedInfo.replaceChildren(h('span', { class: 'kicon mono' }, icon('key')), h('div', { class: 'grow' }, h('b', {}, isOwner ? t('key.missingSaved') : t('key.ownersSaved'))));
    noneNote.hidden = !(v === 'none' && info);
  };
  const noneNote = h('p', { class: 'small warn-text', hidden: true }, t('key.noneButStored'));
  sel.addEventListener('change', sync);
  const manage = isOwner && h('button', { type: 'button', class: 'btn sm', title: t('key.manage'), onclick: () => { $('#dlg').close(); openSettings('keys'); } }, icon('key'), t('key.manageShort'));
  opts(state.sshKeys || []);
  if (isOwner && !state.me.publicMode) api('plugins/ssh/keys', { bg: true }).then((k) => { state.sshKeys = k; opts(k); }).catch(() => {});
  return h('div', { class: 'field keyfield' }, f.label,
    h('div', { class: 'acts keypick' }, sel, manage), savedInfo, ownPanel, noneNote, ref,
    h('p', { class: 'muted small' }, isOwner ? t('key.hint2') : t('key.notOwner')));
}
export function showPublicKey(pub, info) {
  dialog(t('key.publicTitle'), [h('p', { class: 'muted small' }, t('key.publicHint')), h('div', { class: 'codeline' }, pub),
    h('p', { class: 'muted small mono' }, info?.fingerprint || ''), h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn sm', onclick: () => copy(pub) }, t('key.copy')))], { cancel: t('common.done') });
}

function collect(k, fd) { const v = {}; for (const f of k.fields) v[f.key] = f.type === 'checkbox' ? fd.get('f_' + f.key) === 'on' : fd.get('f_' + f.key) ?? ''; return v; }

function addUpstream(kind) {
  const k = kindOf(kind);
  dialog(t('conn.addKind', { kind: k.label }), [
    h('label', { class: 'field' }, t('common.name') + ' *', h('input', { name: 'name', required: true, autocomplete: 'off', placeholder: kind === 'uu' ? t('conn.phUu') : t('conn.phOther') })),
    ...k.fields.filter((f) => !(kind === 'uu' && f.key === 'name')).map((f) => fieldInput(f, undefined, false)),
    k.hasLogin && h('p', { class: 'muted small' }, t('conn.qrNext')),
  ], { submit: k.hasLogin ? t('common.continue') : t('common.add'), onSubmit: async (fd) => {
    const u = await api('upstreams', { method: 'POST', body: { kind, name: fd.get('name'), values: { ...collect(k, fd), ...(kind === 'uu' ? { name: fd.get('name') } : {}) } } });
    await loadUpstreams();
    if (k.hasLogin) setTimeout(() => qrLogin(u), 50);
  } });
}
export function editUpstream(k, u) {
  dialog(t('conn.editTitle', { name: u.name }), [
    h('label', { class: 'field' }, t('common.name'), h('input', { name: 'name', value: u.name, autocomplete: 'off' })),
    ...k.fields.filter((f) => !(u.kind === 'uu' && f.key === 'name')).map((f) => fieldInput(f, u.config[f.key], true, u)),
    u.secretsSet.length > 0 && h('p', { class: 'muted small' }, t('conn.stored', { list: u.secretsSet.join(', ') })),
  ], { onSubmit: async (fd) => { await api(`upstreams/${u.id}`, { method: 'PUT', body: { name: fd.get('name'), values: collect(k, fd) } }); await loadUpstreams(); } });
}
