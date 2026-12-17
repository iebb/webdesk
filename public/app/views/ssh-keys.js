// Settings: the user's SSH keys.
import { t } from '../../i18n/index.js';
import { api } from '../core/api.js';
import { showPublicKey } from './connection-form.js';
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { loadSecurity, when } from './settings.js';
import { state } from '../core/state.js';
import { copy, dialog, toast } from '../core/ui.js';

// SSH keys: the user's own key manager. Private keys never come back to the browser.
export const keyType = (k) => `${String(k.type || '').replace(/^ssh-|^ecdsa-sha2-/, '').toUpperCase()}${k.bits ? ' ' + k.bits : ''}`;
const keysUsing = (id) => state.upstreams.filter((u) => u.kind === 'ssh' && u.access === 'owner' && u.config?.keyRef === id);
export async function keysTab(body) {
  let keys;
  try { keys = state.sshKeys = await api('plugins/ssh/keys'); } catch (e) { body.replaceChildren(h('div', { class: 'card' }, h('p', { class: 'desc' }, e.message))); return; }
  const shared = state.me.publicMode;
  const row = (k) => {
    const used = keysUsing(k.id);
    return h('div', { class: 'row keyrow' }, h('div', { class: 'kicon' }, icon('key')),
      h('div', { class: 'grow' }, h('b', {}, k.name, k.generated && h('span', { class: 'chip' }, t('keys.madeHere')), k.encrypted && h('span', { class: 'chip' }, t('key.encrypted'))),
        h('span', { class: 'mono' }, `${keyType(k)} · ${k.fingerprint}`),
        h('span', {}, [t('keys.added', { when: when(k.createdAt) }), k.lastUsed ? t('keys.used', { when: when(k.lastUsed) }) : t('keys.neverUsed'),
          used.length ? t('keys.inUse', { n: used.length }) : t('keys.notInUse')].join(' · '))),
      h('div', { class: 'acts' },
        h('button', { class: 'btn ghost iconbtn', title: t('keys.copyPublic'), onclick: () => copy(k.publicKey) }, icon('copy')),
        h('button', { class: 'btn ghost iconbtn', title: t('keys.rename'), onclick: async () => { const n = prompt(t('keys.rename'), k.name); if (n && n.trim() !== k.name) { try { await api('plugins/ssh/keys/rename', { method: 'POST', body: { id: k.id, name: n } }); loadSecurity(); } catch (e) { toast(e.message, true); } } } }, icon('pencil')),
        !shared && h('button', { class: 'btn ghost iconbtn', title: t('common.remove'), onclick: async () => {
          if (!confirm(used.length ? t('keys.removeUsed', { name: k.name, list: used.map((u) => u.name).join(', ') }) : t('keys.removeConfirm', { name: k.name }))) return;
          try { await api('plugins/ssh/keys/delete', { method: 'POST', body: { id: k.id } }); toast(t('keys.removed')); loadSecurity(); } catch (e) { toast(e.message, true); }
        } }, icon('trash'))));
  };
  body.replaceChildren(h('div', { class: 'card' },
    h('div', { class: 'cardhead' }, h('div', { class: 'grow' }, h('h3', {}, t('keys.title')), h('p', { class: 'desc' }, t('keys.desc'))),
      !shared && h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn sm primary', onclick: importKeyDialog }, icon('plus'), t('keys.import')), h('button', { type: 'button', class: 'btn sm', onclick: generateKeyDialog }, t('keys.generate')))),
    shared && h('p', { class: 'small warn-text' }, t('keys.sharedPc')),
    keys.length ? h('div', { class: 'keylist' }, keys.map(row)) : h('div', { class: 'keyempty' }, icon('key'), h('p', {}, t('keys.empty')))),
    h('p', { class: 'muted small', style: 'max-width:860px' }, t('keys.footnote')));
}
function importKeyDialog() {
  const nameIn = h('input', { name: 'name', autocomplete: 'off', maxlength: 60, placeholder: t('keys.namePh') });
  const ta = h('textarea', { name: 'privateKey', class: 'keybox', required: true, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'data-gramm': 'false', placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----' });
  const take = async (f) => {
    if (!f) return;
    if (f.size > 16 * 1024) { toast(t('key.tooLarge'), true); return; }
    const text = await f.text();
    if (/^(ssh-|ecdsa-|sk-)\S+ AAAA/.test(text.trim())) { toast(t('key.isPublic'), true); return; }
    ta.value = text; if (!nameIn.value) nameIn.value = f.name.replace(/\.(pem|key|ppk|txt)$/i, '');
  };
  const file = h('input', { type: 'file', hidden: true, accept: '.pem,.key,.ppk,text/plain,application/octet-stream', onchange: () => { take(file.files[0]); file.value = ''; } });
  const drop = h('div', { class: 'keydrop', ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'), ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer.files[0]); } },
    ta, h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn sm', onclick: () => file.click() }, icon('folder'), t('keys.chooseFile')), h('span', { class: 'muted small droptext' }, t('keys.orDrop'))), file);
  dialog(t('keys.importTitle'), [
    h('label', { class: 'field' }, t('common.name'), nameIn),
    h('div', { class: 'field' }, t('keys.privateKey'), drop),
    h('label', { class: 'field' }, t('keys.passphrase'), h('input', { name: 'passphrase', type: 'password', autocomplete: 'off', placeholder: t('keys.passphrasePh') })),
    h('p', { class: 'muted small' }, t('keys.importHint')),
  ], { submit: t('keys.import'), wide: true, onSubmit: async (fd) => {
    await api('plugins/ssh/keys/import', { method: 'POST', body: { name: fd.get('name'), privateKey: fd.get('privateKey'), passphrase: fd.get('passphrase') } });
    toast(t('keys.imported')); loadSecurity();
  } });
}
export function generateKeyDialog(after) {
  dialog(t('keys.generateTitle'), [
    h('label', { class: 'field' }, t('common.name'), h('input', { name: 'name', autocomplete: 'off', maxlength: 60, placeholder: t('keys.namePh'), required: true })),
    h('p', { class: 'muted small' }, t('keys.generateHint')),
  ], { submit: t('keys.generate'), onSubmit: async (fd) => {
    const k = await api('plugins/ssh/keys/generate', { method: 'POST', body: { name: fd.get('name') } });
    if (state.view === 'security') loadSecurity();
    setTimeout(() => { showPublicKey(k.publicKey, k); if (typeof after === 'function') after(k); }, 0);
  } });
}
