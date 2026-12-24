// The terminals running on this connection: switch to one, start another, or end one. Opened from the session bar.
import { h } from '/app/core/dom.js';
import { icon } from '/app/core/icons.js';
import { lang, t } from '/i18n/index.js';

export function shellsPanel(container, { ask, open, focus }) {
  const button = (ic, label, run) => h('button', { type: 'button', class: 'btn ghost iconbtn', title: label, 'aria-label': label, onclick: run }, icon(ic));
  const body = h('div', { class: 'snip-body' });
  const root = h('aside', { class: 'snip', hidden: true, 'aria-label': t('ssh.shells.title') },
    h('div', { class: 'snip-head' }, h('b', {}, t('ssh.shells.title')), button('plus', t('ssh.shells.add'), () => { close(); open('new'); }), button('x', t('sdk.snip.close'), () => close())), body);
  container.append(root);
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  const close = () => { root.hidden = true; focus(); };
  const when = (at) => new Date(at).toLocaleString(lang(), { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  return {
    toggle() { if (!root.hidden) return close(); root.hidden = false; body.replaceChildren(h('p', { class: 'muted small' }, t('sdk.files.loading'))); ask({ t: 'shells' }); root.querySelector('button').focus(); },
    show(list) {
      body.replaceChildren(...list.map((s) => h('div', { class: 'snip-item' + (s.here ? ' on' : '') },
        h('button', { type: 'button', class: 'snip-use', disabled: s.here, onclick: () => { close(); open(s.id); } }, h('b', {}, s.title || t('ssh.shells.untitled')),
          h('span', { class: 'muted small' }, `${t('ssh.shells.since', { when: when(s.started) })} · ${t(s.here ? 'ssh.shells.here' : s.open ? 'ssh.shells.elsewhere' : 'ssh.shells.waiting')}`)),
        !s.here && h('div', { class: 'snip-acts' }, button('trash', t('ssh.shells.end'), () => { if (confirm(t('ssh.shells.endConfirm'))) ask({ t: 'end', id: s.id }); })))),
      h('p', { class: 'muted small' }, t('ssh.shells.help')));
    },
    dispose() { root.remove(); },
  };
}
