// Automation page (plugin page): alerts for your servers, and agent tasks that run on a schedule.
//   /automation   /automation/tasks   /automation/tasks/<id>
import { t, register } from '/i18n/index.js';
import strings from './i18n.js';
import { alertsView } from './alerts.js';
import { tasksView } from './tasks.js';
register('automation', strings);

const REFRESH_MS = 8000;
export function mount(container, sdk, { rest, navigate }) {
  const { h, icon, toast, dialog, me } = sdk;
  const api = (p, o) => sdk.api('plugins/automation/' + p, o);
  if (!document.querySelector('link[data-automation]')) document.head.append(h('link', { rel: 'stylesheet', href: '/plugins/automation/page.css', dataset: { automation: '1' } }));
  const root = h('div', { class: 'auto' }), body = h('div');
  container.append(root);
  let alive = true, timer = null, seen = '';
  const tab = () => (rest.split('/')[0] === 'tasks' ? 'tasks' : 'alerts');
  const act = async (work, done) => { try { await work(); if (done) toast(done); } catch (e) { toast(e.message, true); } load(true); };
  const ctx = { sdk, api, act, navigate, reload: () => load(true) };

  // Where messages go, or how to set that up.
  function delivery(d) {
    if (d.on) return h('div', { class: 'auto-to' + (d.problem ? ' off' : '') }, icon('bell'), h('span', {}, d.problem ? t('automation.notArriving', { target: d.target, why: d.problem }) : t('automation.goesTo', { target: d.target })), !me.publicMode && h('button', { type: 'button', class: 'btn sm', onclick: () => act(() => api('test', { method: 'POST', body: {} }), t('automation.testSent')) }, t('automation.test')));
    return h('div', { class: 'auto-to off' }, icon('bell'), h('span', {}, t(me.role === 'admin' ? 'automation.notSetUp' : 'automation.askAdmin')), me.role === 'admin' && h('button', { type: 'button', class: 'btn sm primary', onclick: setUp }, t('automation.setUp')));
  }
  async function setUp() {
    let p; try { p = (await sdk.api('admin/plugins')).find((x) => x.id === 'notify'); } catch (e) { return toast(e.message, true); }
    const options = p.settings.find((f) => f.key === 'format').options;
    dialog(t('automation.setupTitle'), [h('p', { class: 'muted small' }, t('automation.setupHelp')),
      h('label', { class: 'field' }, t('automation.format'), h('select', { name: 'format' }, options.map((o) => h('option', { value: o.value, selected: o.value === p.values.format }, o.label)))),
      h('label', { class: 'field' }, t('automation.url'), h('input', { name: 'url', type: 'url', required: true, autocomplete: 'off', placeholder: 'https://hooks.slack.com/… · https://ntfy.sh/…' }))],
    { onSubmit: async (f) => { await sdk.api('admin/plugins/notify', { method: 'PUT', body: { enabled: true, values: { url: f.get('url').trim(), format: f.get('format') } } }); load(true); } });
  }

  async function load(force = false) {
    clearTimeout(timer);
    const now = tab(); let data;
    try { data = await api(now, { bg: true }); } catch (e) { if (alive) body.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
    if (!alive || tab() !== now) return;
    const key = JSON.stringify([rest, data]); // redraw only what changed, so nothing moves under the pointer
    if (force || key !== seen) { seen = key; draw(now, data); }
    timer = setTimeout(() => (document.hidden ? (timer = setTimeout(load, REFRESH_MS)) : load()), REFRESH_MS);
  }
  function draw(now, data) {
    root.replaceChildren(
      h('div', { class: 'seg auto-tabs', role: 'group' }, [['alerts', t('automation.tabAlerts')], ['tasks', t('automation.tabTasks')]].map(([id, label]) => h('button', { type: 'button', class: now === id ? 'on' : '', 'aria-pressed': String(now === id), onclick: () => navigate(id === 'tasks' ? 'tasks' : '') }, label))),
      delivery(data.delivery), body);
    body.replaceChildren(...[(now === 'tasks' ? tasksView : alertsView)(ctx, data, rest.split('/')[1] || '')].flat());
  }
  root.append(h('div', { class: 'skeleton', style: 'max-width:860px;height:140px' }));
  load(true);
  return { update(r) { rest = r; load(true); }, dispose() { alive = false; clearTimeout(timer); } };
}
