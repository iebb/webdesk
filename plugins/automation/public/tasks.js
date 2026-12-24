// The Scheduled tasks tab: the list, one task with its results, and the form.
import { lang, t } from '/i18n/index.js';
import { logout } from '/app/core/signout.js';
import { openSettings } from '/app/views/settings.js';
import { when as time } from './alerts.js';

const dayName = (d, width = 'short') => new Intl.DateTimeFormat(lang(), { weekday: width, timeZone: 'UTC' }).format(Date.UTC(2026, 1, 1 + d)); // 1 February 2026 was a Sunday
function plan(w) {
  if (w.kind === 'hours') return w.every === 1 ? t('automation.everyHour') : t('automation.everyHours', { n: w.every });
  const days = w.days.join(''), here = Intl.DateTimeFormat().resolvedOptions().timeZone, at = w.at + (w.tz === here ? '' : ` (${w.tz})`);
  return days === '0123456' ? t('automation.everyDay', { at }) : days === '12345' ? t('automation.weekdays', { at }) : t('automation.onDays', { days: w.days.map((d) => dayName(d)).join(', '), at });
}
const LABEL = { ok: () => t('automation.stOk'), attention: () => t('automation.stAttention'), failed: () => t('automation.stFailed'), missed: () => t('automation.stMissed') };
const TONE = { ok: 'ok', attention: 'warn', failed: 'warn', missed: '' };

export function tasksView(ctx, data, id) {
  const { sdk, api, act, navigate } = ctx, { h, icon, md, me } = sdk;
  const chip = (s) => h('span', { class: 'chip ' + TONE[s] }, LABEL[s]());
  const post = (task, what, body = {}) => act(() => api(`tasks/${task.id}/${what}`, { method: 'POST', body }));
  const mayEdit = data.may && !me.publicMode;
  const button = (ic, label, run, cls = '') => h('button', { type: 'button', class: 'btn sm ' + cls, title: label, 'aria-label': label, onclick: (e) => { e.stopPropagation(); run(); } }, icon(ic));
  const buttons = (x) => !me.publicMode && h('div', { class: 'acts' }, mayEdit && [button('play', t('automation.run'), () => post(x, 'run')), button('pencil', t('automation.edit'), () => form(ctx, data, x))],
    button('trash', t('automation.remove'), () => confirm(t('automation.removeConfirm', { name: x.name })) && act(async () => { await api('tasks/' + x.id, { method: 'DELETE' }); if (id) navigate('tasks'); }), 'danger'));
  const onOff = (x) => h('label', { class: 'switch', title: t(x.on ? 'automation.turnOff' : 'automation.turnOn'), onclick: (e) => e.stopPropagation() }, h('input', { type: 'checkbox', role: 'switch', checked: x.on && data.may, disabled: !mayEdit, 'aria-label': t(x.on ? 'automation.turnOff' : 'automation.turnOn'), onchange: (e) => post(x, 'turn', { on: e.target.checked }) }), h('i'));
  const state = (x) => [plan(x.when), x.running ? t('automation.running') : x.on && data.may ? t('automation.next', { when: time(x.next) }) : t('automation.paused')].join(' · ');

  const task = id && data.tasks.find((x) => x.id === id);
  if (task) {
    const names = task.connections.map((c) => data.connections.find((x) => x.id === c)?.name).filter(Boolean);
    return [h('div', { class: 'auto-head' }, h('button', { type: 'button', class: 'btn sm ghost', onclick: () => navigate('tasks') }, icon('back'), t('automation.back')), h('div', { class: 'grow' }, h('b', {}, task.name), h('span', { class: 'muted small' }, state(task))), buttons(task), onOff(task)),
      h('div', { class: 'cards' },
        h('div', { class: 'card' }, h('h3', {}, t('automation.what')), h('p', { class: 'auto-prompt' }, task.prompt), h('div', { class: 'auto-chips' }, names.map((n) => h('span', { class: 'chip' }, n)), task.exec && h('span', { class: 'chip warn' }, t('automation.fExec')), task.files && h('span', { class: 'chip warn' }, t('automation.fFiles')))),
        h('div', { class: 'card' }, h('h3', {}, t('automation.runs')), task.running && h('p', { class: 'auto-ok' }, h('i', { class: 'dot on' }), t('automation.running')), !task.runs.length && !task.running && h('p', { class: 'muted' }, t('automation.noRuns')),
          task.runs.map((r, i) => h('details', { class: 'auto-run', open: i === 0 }, h('summary', {}, chip(r.status), h('span', { class: 'grow' }, time(r.at)), r.ms > 0 && h('span', { class: 'muted small' }, `${Math.round(r.ms / 1000)} s`)),
            r.status === 'missed' ? h('p', { class: 'muted' }, t('automation.missedHelp')) : [h('div', { class: 'auto-text' }, md(r.text || '–')), r.report && r.report !== r.text && h('div', { class: 'auto-text muted' }, md(r.report)),
              r.run && h('button', { type: 'button', class: 'btn sm', onclick: () => { history.pushState(null, '', '/activity/' + r.run); dispatchEvent(new PopStateEvent('popstate')); } }, icon('activity'), t('automation.recording'))]))))];
  }
  return [h('div', { class: 'cards' },
    data.problem && h('div', { class: 'card' }, h('h3', {}, t('automation.needsAssistant')), h('p', { class: 'desc' }, data.problem), h('button', { type: 'button', class: 'btn sm', onclick: () => openSettings('ai') }, t('automation.goSettings'))),
    h('div', { class: 'card' }, h('div', { class: 'cardhead' }, h('div', { class: 'grow' }, h('h3', {}, t('automation.tabTasks')), h('p', { class: 'desc' }, t(data.may ? 'automation.tasksHelp' : 'automation.adminsOnly'))),
      mayEdit && !data.problem && h('button', { type: 'button', class: 'btn sm primary', onclick: () => form(ctx, data) }, icon('plus'), t('automation.add'))),
      data.tasks.length ? data.tasks.map((x) => h('div', { class: 'row auto-task', onclick: () => navigate('tasks/' + x.id), ...sdk.pressable(() => navigate('tasks/' + x.id), x.name) }, h('div', { class: 'kicon' }, icon('clock')),
        h('div', { class: 'grow' }, h('b', {}, x.name), h('span', {}, state(x))), x.runs[0] && chip(x.runs[0].status), buttons(x), onOff(x)))
        : h('p', { class: 'muted' }, t('automation.noTasks')),
      mayEdit && !data.problem && !data.tasks.length && h('div', { class: 'auto-examples' }, [[t('automation.ex1Name'), t('automation.ex1Text')], [t('automation.ex2Name'), t('automation.ex2Text')]].map(([name, prompt]) =>
        h('button', { type: 'button', onclick: () => form(ctx, data, { name, prompt, exec: true }) }, h('b', {}, name), h('span', { class: 'muted small' }, prompt))))))];
}

function form({ sdk, api, reload }, data, x = {}) {
  const { h, dialog } = sdk, w = x.when || { kind: 'days', at: '08:00', days: [0, 1, 2, 3, 4, 5, 6] };
  const days = new Set(w.days || [1, 2, 3, 4, 5]);
  const dayRow = h('div', { class: 'auto-days', role: 'group' }, [1, 2, 3, 4, 5, 6, 0].map((d) => h('button', { type: 'button', class: 'btn sm' + (days.has(d) ? ' on' : ''), 'aria-pressed': String(days.has(d)), 'aria-label': dayName(d, 'long'),
    onclick: (e) => { const on = !days.has(d); if (on) days.add(d); else days.delete(d); e.currentTarget.classList.toggle('on', on); e.currentTarget.setAttribute('aria-pressed', String(on)); } }, dayName(d))));
  const byDay = h('div', { hidden: w.kind !== 'days' }, dayRow, h('label', { class: 'field' }, t('automation.fTime'), h('input', { type: 'time', name: 'at', value: w.at || '08:00' })));
  const byHour = h('label', { class: 'field', hidden: w.kind !== 'hours' }, h('select', { name: 'every' }, [1, 2, 3, 4, 6, 8, 12].map((n) => h('option', { value: n, selected: n === (w.every || 6) }, n === 1 ? t('automation.everyHour') : t('automation.everyHours', { n })))));
  const kind = h('select', { name: 'kind', onchange: () => { byDay.hidden = kind.value !== 'days'; byHour.hidden = kind.value !== 'hours'; } }, h('option', { value: 'days', selected: w.kind === 'days' }, t('automation.optDays')), h('option', { value: 'hours', selected: w.kind === 'hours' }, t('automation.optHours')));
  const send = [['attention', t('automation.sendAttention')], ['always', t('automation.sendAlways')], ['never', t('automation.sendNever')]];
  dialog(t(x.id ? 'automation.editTitle' : 'automation.newTitle'), [
    !data.fresh && h('div', { class: 'auto-fresh' }, h('span', {}, t('automation.fresh')), h('button', { type: 'button', class: 'btn sm', onclick: () => logout(false) }, t('automation.signInAgain'))),
    h('label', { class: 'field' }, t('automation.fName'), h('input', { name: 'name', required: true, maxlength: 80, value: x.name || '', autocomplete: 'off' })),
    h('label', { class: 'field' }, t('automation.fPrompt'), h('textarea', { name: 'prompt', required: true, maxlength: 8000, rows: 5, placeholder: t('automation.promptPh') }, x.prompt || '')),
    h('label', { class: 'field' }, t('automation.fWhen'), kind), byDay, byHour,
    h('div', { class: 'field' }, t('automation.fConns'), data.connections.length ? h('div', { class: 'auto-conns' }, data.connections.map((c) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'conn', value: c.id, checked: x.connections ? x.connections.includes(c.id) : data.connections.length === 1 }), c.name))) : h('p', { class: 'muted small' }, t('automation.fConnsNone'))),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'exec', checked: x.exec ?? true }), t('automation.fExec')),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'files', checked: !!x.files }), t('automation.fFiles')),
    h('p', { class: 'muted small' }, t('automation.unattended')),
    h('label', { class: 'field' }, t('automation.fSend'), h('select', { name: 'send' }, send.map(([v, l]) => h('option', { value: v, selected: v === (x.send || 'attention') }, l)))),
  ], { wide: true, onSubmit: async (f) => {
    await api('tasks', { method: 'POST', body: { id: x.id, name: f.get('name'), prompt: f.get('prompt'), connections: f.getAll('conn'), exec: f.get('exec') === 'on', files: f.get('files') === 'on', send: f.get('send'),
      when: f.get('kind') === 'hours' ? { kind: 'hours', every: Number(f.get('every')) } : { kind: 'days', at: f.get('at'), days: [...days], tz: Intl.DateTimeFormat().resolvedOptions().timeZone } } });
    reload();
  } });
}
