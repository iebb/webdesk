// Import sessions from other clients.
import { t } from '../../i18n/index.js';
import { api } from '../core/api.js';
import { loadUpstreams } from './devices.js';
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { kindMark, kindOf } from '../core/kinds.js';
import { state } from '../core/state.js';
import { dialog, toast } from '../core/ui.js';

// Import sessions from Termius, SSH config, PuTTY, MobaXterm, .rdp, Remmina or CSV. Files are read in the
// browser and parsed on the gateway; nothing is created until the user confirms the preview.
export function importSessions() {
  const files = [];
  const list = h('div', { class: 'imp-list' });
  const pasteBox = h('textarea', { rows: 5, placeholder: t('imp.pastePh'), spellcheck: 'false', class: 'mono' });
  const picker = h('input', { type: 'file', multiple: true, hidden: true, accept: '.csv,.reg,.mxtsessions,.rdp,.remmina,.txt,.conf,config,*', onchange: async () => { for (const f of picker.files) { if (f.size > 2 << 20) { toast(t('imp.tooLarge', { name: f.name }), true); continue; } files.push({ name: f.name, text: await f.text() }); } picker.value = ''; preview(); } });
  let items = [];
  const WARN = { noUser: t('imp.w.noUser'), keyFile: t('imp.w.keyFile'), jumpHost: t('imp.w.jumpHost'), password: t('imp.w.password') };
  async function preview() {
    const all = [...files, ...(pasteBox.value.trim() ? [{ name: t('imp.pasted'), text: pasteBox.value }] : [])];
    if (!all.length) { list.replaceChildren(); return; }
    try { items = (await api('import/preview', { method: 'POST', body: { files: all } })).items; } catch (e) { toast(e.message, true); return; }
    items.forEach((x) => { x.pick = x.available && !x.duplicate; });
    draw();
  }
  function draw() {
    list.replaceChildren(items.length ? h('div', { class: 'imp-head muted small' }, t('imp.found', { n: items.length }), ' · ', [...new Set(items.map((x) => x.format))].join(', ')) : h('p', { class: 'muted small' }, t('imp.none')),
      ...items.map((x) => h('label', { class: 'imp-row' + (x.available ? '' : ' off') },
        h('input', { type: 'checkbox', checked: x.pick, disabled: !x.available, onchange: (e) => { x.pick = e.target.checked; } }),
        h('span', { class: 'kicon' + (kindOf(x.kind)?.icon ? '' : ' mono') }, kindMark(x.kind)),
        h('span', { class: 'grow' }, h('b', {}, x.name), h('span', { class: 'muted small' }, [`${x.values.username ? x.values.username + '@' : ''}${x.values.host}${x.values.port ? ':' + x.values.port : ''}`, x.folder.length && '📁 ' + x.folder.join(' / '), x.jump && t('imp.via', { name: x.jump }), x.duplicate && t('imp.dup'), !x.available && t('imp.unavailable'), ...x.warnings.map((w) => WARN[w])].filter(Boolean).join(' · '))))));
  }
  dialog(t('imp.title'), [
    h('p', { class: 'muted small' }, t('imp.desc')),
    h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn sm', onclick: () => picker.click() }, icon('plus'), t('imp.choose')), h('button', { type: 'button', class: 'btn sm', onclick: preview }, t('imp.check'))),
    picker, pasteBox, list,
    h('p', { class: 'muted small' }, t('imp.secrets')),
  ], { wide: true, submit: t('imp.go'), onSubmit: async () => {
    if (!items.length) await preview();
    const pick = items.filter((x) => x.pick);
    if (!pick.length) throw new Error(t('imp.nothing'));
    const r = await api('import/apply', { method: 'POST', body: { items: pick } });
    state.org = await api('organizer');
    toast(t('imp.done', { n: r.created }) + (r.skipped.length ? ' · ' + t('imp.skipped', { n: r.skipped.length }) : ''));
    loadUpstreams();
  } });
}
