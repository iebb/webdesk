// The Alerts tab: what is wrong now, which connections are watched, and what happened before.
import { lang, t } from '/i18n/index.js';
import { kindMark } from '/app/core/kinds.js';

const pct = (n) => `${Math.round(n)}%`;
export const when = (at) => new Date(at).toLocaleString(lang(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
function lasted(ms) {
  const m = Math.max(1, Math.round(ms / 60_000)), f = (value, unit) => new Intl.NumberFormat(lang(), { style: 'unit', unit, unitDisplay: 'short' }).format(value);
  return m < 90 ? f(m, 'minute') : m < 2880 ? f(Math.round(m / 60), 'hour') : f(Math.round(m / 1440), 'day');
}
function title(p) {
  const v = { name: p.name, subject: p.subject, pct: typeof p.value === 'number' ? pct(p.value) : '', n: typeof p.value === 'number' ? p.value.toFixed(1) : '' };
  return { down: () => t('automation.pDown', v), disk: () => t('automation.pDisk', v), mem: () => t('automation.pMem', v), load: () => t('automation.pLoad', v), setup: () => t('automation.pSetup', v) }[p.rule]();
}

export function alertsView({ sdk, api, act }, data) {
  const { h, icon, dialog, me } = sdk;
  const save = (id, watch) => act(() => api('alerts/' + encodeURIComponent(id), { method: 'PUT', body: { watch } }));

  function limits(r) {
    const w = r.watch || data.defaults;
    const num = (key, label, extra) => h('label', { class: 'field' }, label, h('input', { name: key, type: 'number', value: w[key] ?? '', step: 'any', ...extra }));
    dialog(t('automation.limitsTitle', { name: r.name }), [
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'down', checked: w.down }), t('automation.ruleDown')),
      num('disk', t('automation.ruleDisk'), { min: 1, max: 100 }), num('mem', t('automation.ruleMem'), { min: 1, max: 100 }), num('load', t('automation.ruleLoad'), { min: 0.1, max: 100 }),
      h('p', { class: 'muted small' }, t('automation.limitsHelp'))],
    { onSubmit: async (f) => { await api('alerts/' + encodeURIComponent(r.id), { method: 'PUT', body: { watch: { down: f.get('down') === 'on', disk: f.get('disk'), mem: f.get('mem'), load: f.get('load') } } }); act(async () => {}); } });
  }
  const problem = (p, over) => h('div', { class: 'row' }, h('i', { class: 'dot ' + (over ? '' : p.rule === 'down' ? 'bad' : 'warn') }),
    h('div', { class: 'grow' }, h('b', {}, title(p)), h('span', {}, [over ? `${when(p.at)} · ${lasted(p.ended - p.at)}` : t('automation.since', { when: when(p.at) }), typeof p.value === 'string' && p.value].filter(Boolean).join(' · '))));

  function figures(r) {
    if (!r.watch) return h('span', {}, t('automation.notWatched'));
    if (r.down) return h('span', { class: 'bad' }, t('automation.isDown', { why: r.down }));
    if (r.problem) return h('span', { class: 'warn' }, t('automation.cantWatch', { why: r.problem }));
    if (!r.at) return h('span', {}, t('automation.checking'));
    if (!r.now) return h('span', {}, t('automation.answers'));
    const part = (text, high) => h('span', { class: high ? 'warn' : '' }, text), w = r.watch, s = r.now, mem = s.mem?.used != null && s.mem.total ? 100 * s.mem.used / s.mem.total : null;
    return h('div', { class: 'auto-now' }, s.disks.slice(0, 4).map((d) => { const v = 100 * d.used / d.total; return part(t('automation.disk', { mount: d.mount, pct: pct(v) }), w.disk && v >= w.disk); }),
      mem != null && part(t('automation.memory', { pct: pct(mem) }), w.mem && mem >= w.mem), s.load?.length > 0 && part(t('automation.load', { n: s.load[0].toFixed(2) }), w.load && s.load[1] / s.cores >= w.load));
  }
  const row = (r) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, kindMark(r.kind)), h('div', { class: 'grow' }, h('b', {}, r.name), figures(r)),
    r.how === 'figures' && r.watch && !me.publicMode && h('button', { type: 'button', class: 'btn ghost iconbtn', title: t('automation.limits'), 'aria-label': t('automation.limits'), onclick: () => limits(r) }, icon('gear')),
    h('label', { class: 'switch', title: t('automation.watch', { name: r.name }) }, h('input', { type: 'checkbox', role: 'switch', checked: !!r.watch, disabled: me.publicMode, 'aria-label': t('automation.watch', { name: r.name }), onchange: (e) => save(r.id, e.target.checked ? data.defaults : null) }), h('i')));
  const watched = data.rows.some((r) => r.watch);
  return [h('div', { class: 'cards' },
    watched && h('div', { class: 'card' + (data.open.length ? ' auto-open' : '') }, h('h3', {}, t('automation.openTitle')), data.open.length ? data.open.map((p) => problem(p)) : h('p', { class: 'auto-ok' }, h('i', { class: 'dot on' }), t('automation.none'))),
    h('div', { class: 'card' }, h('h3', {}, t('automation.watchTitle')), h('p', { class: 'desc' }, t('automation.watchHelp')), data.rows.length ? data.rows.map(row) : h('p', { class: 'muted' }, t('automation.noConns'))),
    data.history.length > 0 && h('div', { class: 'card' }, h('h3', {}, t('automation.history')), data.history.slice(0, 20).map((p) => problem(p, true))))];
}
