// Snippets: commands the user saved to their account, in a panel beside any terminal. Picking one puts it at
// the prompt, so it can be checked first; the play button also presses Enter. On a shared computer saved
// snippets can be used but not changed.
import { api } from '/app/core/api.js';
import { h } from '/app/core/dom.js';
import { icon } from '/app/core/icons.js';
import { t, register } from '/i18n/index.js';
import strings from './i18n.js';
register('sdk', strings);

export function snippetPanel(wrap, { term, send, publicMode }) {
  let list = null, failed = '';
  const search = h('input', { type: 'search', placeholder: t('sdk.snip.search'), 'aria-label': t('sdk.snip.search'), spellcheck: 'false', autocapitalize: 'off' });
  const body = h('div', { class: 'snip-body' });
  const button = (ic, label, run) => h('button', { type: 'button', class: 'btn ghost iconbtn', title: label, 'aria-label': label, onclick: run }, icon(ic));
  const root = h('aside', { class: 'snip', hidden: true, 'aria-label': t('sdk.snip.title') },
    h('div', { class: 'snip-head' }, h('b', {}, t('sdk.snip.title')), !publicMode && button('plus', t('sdk.snip.add'), () => edit()), button('x', t('sdk.snip.close'), () => close())),
    search, body);
  wrap.append(root);

  const found = () => { const q = search.value.trim().toLowerCase().split(/\s+/); return (list || []).filter((s) => q.every((w) => `${s.name} ${s.command}`.toLowerCase().includes(w))); };
  /** Put a snippet at the prompt; with run, press Enter too. */
  function use(s, run) {
    // Without bracketed paste every line runs as it arrives, whether or not run was asked for.
    if (!run && s.command.includes('\n') && !term.modes.bracketedPasteMode && !confirm(t('sdk.snip.lines'))) return;
    term.paste(s.command);
    if (run) send('\r');
    if (wrap.clientWidth < 700) close(); else term.focus();
  }
  function draw() {
    search.hidden = false;
    const hits = found();
    body.replaceChildren(...(failed ? [h('p', { class: 'err' }, failed)] : !list ? [h('p', { class: 'muted small' }, t('sdk.files.loading'))]
      : hits.length ? hits.map((s) => h('div', { class: 'snip-item' },
        h('button', { type: 'button', class: 'snip-use', title: t('sdk.snip.insert'), onclick: () => use(s) }, h('b', {}, s.name), h('code', {}, s.command)),
        h('div', { class: 'snip-acts' }, button('play', t('sdk.snip.run'), () => use(s, true)), !publicMode && button('pencil', t('sdk.snip.edit'), () => edit(s)))))
        : [h('p', { class: 'muted small' }, t(list.length ? 'sdk.snip.noMatch' : publicMode ? 'sdk.snip.emptyShared' : 'sdk.snip.empty'))]));
  }
  async function load() {
    try { list = await api('snippets'); failed = ''; } catch (e) { failed = e.message; }
    if (!root.querySelector('form')) draw();
  }
  function edit(s) {
    const name = h('input', { name: 'name', required: true, maxlength: 80, autocomplete: 'off', value: s?.name || '' });
    const command = h('textarea', { name: 'command', required: true, maxlength: 8000, spellcheck: 'false', autocapitalize: 'off', rows: 5 });
    command.value = s?.command ?? term.getSelection().trim();
    const err = h('p', { class: 'err' });
    const done = async (work) => { try { await work(); list = await api('snippets'); draw(); } catch (e) { err.textContent = e.message; } };
    search.hidden = true;
    body.replaceChildren(h('form', { onsubmit: (e) => { e.preventDefault(); done(() => api('snippets', { method: 'POST', body: { id: s?.id, name: name.value, command: command.value } })); } },
      h('label', { class: 'field' }, t('sdk.snip.name'), name), h('label', { class: 'field' }, t('sdk.snip.command'), command), err,
      h('div', { class: 'snip-acts' }, s && h('button', { type: 'button', class: 'btn sm danger', onclick: () => confirm(t('sdk.snip.deleteConfirm', { name: s.name })) && done(() => api(`snippets/${s.id}`, { method: 'DELETE' })) }, t('sdk.snip.delete')),
        h('span', { class: 'grow' }), h('button', { type: 'button', class: 'btn sm ghost', onclick: draw }, t('sdk.prompt.cancel')), h('button', { class: 'btn sm primary' }, t('sdk.snip.save')))));
    name.focus();
  }
  search.addEventListener('input', draw);
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const [s] = found(); if (s) use(s, e.metaKey || e.ctrlKey); } });
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); if (root.querySelector('form')) draw(); else close(); } });
  function close() { root.hidden = true; term.focus(); }
  function toggle() { if (!root.hidden) return close(); root.hidden = false; search.value = ''; draw(); search.focus(); load(); }
  return { toggle };
}
