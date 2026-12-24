// Alerts & scheduled tasks: what webdesk does while nobody is looking. watch.js checks servers and reports
// problems; tasks.js runs agent prompts at set times. Both send messages by emitting an event (server/core/hooks.js),
// which the Notifications plugin posts to Slack, Discord, a phone or a webhook.
import { resolve } from '#server/assistant/index.js';
import * as hooks from '#server/core/hooks.js';
import { Upstreams } from '#server/core/store.js';
import * as plugins from '#server/plugins/host.js';
import { cleanWatch, DEFAULTS } from './rules.js';
import * as store from './store.js';
import * as tasks from './tasks.js';
import * as watch from './watch.js';

const LABELS = { en: 'Automation', 'zh-CN': '自动化', 'zh-TW': '自動化', ja: '自動化', ko: '자동화', es: 'Automatización' };
const err = (status, message, extra) => Object.assign(new Error(message), { status, extra });

/** Where messages go: { on, target }, for the page. */
function delivery() {
  if (!plugins.isEnabled('notify')) return { on: false, target: '' };
  try { return plugins.service('notify').status(); } catch { return { on: false, target: '' }; }
}

export default function setup(webdesk) {
  webdesk.page({ id: 'automation', path: 'automation', label: 'Automation', labels: LABELS, icon: 'bell', module: 'page.js' });
  webdesk.settings([{ key: 'tasksAdminsOnly', label: 'Only admins may schedule agent tasks', type: 'checkbox', default: false }]);
  const mayPlan = (c) => c.role === 'admin' || !webdesk.getSettings().tasksAdminsOnly;
  const ownDevice = (c) => { if (c.publicMode) throw err(403, 'Change this on your own device, not a shared computer.'); };

  // ---- alerts ----
  webdesk.route('GET', '/alerts', (c) => {
    const d = store.of(c.user);
    const rows = Upstreams.listFor(c.user).map((u) => ({ u, how: watch.kindOfWatch(plugins.protocol(u.kind)) })).filter((x) => x.how)
      .map(({ u, how }) => { const l = d.watches[u.id] ? watch.latestOf(u.id) : null, s = l?.sample;
        return { id: u.id, name: u.name, kind: u.kind, how, watch: d.watches[u.id] || null, at: l?.at || null, down: l?.down || '', problem: l?.problem || '',
          now: s ? { disks: s.disks, mem: s.mem, load: s.load, cores: s.cores, cpu: s.cpu, uptime: s.uptime } : null }; });
    return { rows, open: Object.values(d.open).sort((a, b) => b.at - a.at), history: d.history.slice(0, 50), defaults: DEFAULTS, delivery: delivery() };
  });
  webdesk.route('PUT', '/alerts/:id', (c, b) => {
    ownDevice(c);
    const u = Upstreams.get(c.params.id, c.user);
    if (!u || !watch.kindOfWatch(plugins.protocol(u.kind))) throw err(404, 'This connection cannot be watched.');
    if (!b.watch) { watch.forget(c.user, u.id); return {}; }
    store.of(c.user).watches[u.id] = cleanWatch(b.watch); store.save(c.user);
    watch.tick().catch(() => {}); // show figures soon
    return {};
  });

  // ---- tasks ----
  webdesk.route('GET', '/tasks', (c) => {
    const r = resolve(c.user);
    return { tasks: tasks.list(c.user), may: mayPlan(c), fresh: c.fresh, problem: r.error || '', delivery: delivery(),
      connections: Upstreams.listFor(c.user).map((u) => ({ id: u.id, name: u.name, kind: u.kind, tools: (plugins.protocol(u.kind)?.tools || []).length > 0 })).filter((u) => u.tools) };
  });
  webdesk.route('POST', '/tasks', (c, b) => {
    ownDevice(c);
    if (!mayPlan(c)) throw err(403, 'Only admins may schedule tasks on this gateway.');
    // Like an agent token, a task goes on acting after this sign-in ends: ask for a recent one.
    if ((b.exec || b.files) && !c.fresh) throw err(403, 'For safety, sign out and sign in again (within 10 minutes) to save a task that may run commands or change files.', { reauth: true });
    return tasks.save(c.user, b);
  });
  webdesk.route('POST', '/tasks/:id/run', (c) => { ownDevice(c); return tasks.runNow(c.user, c.params.id); });
  webdesk.route('POST', '/tasks/:id/turn', (c, b) => { ownDevice(c); return tasks.turn(c.user, c.params.id, b.on); });
  webdesk.route('DELETE', '/tasks/:id', (c) => { ownDevice(c); tasks.remove(c.user, c.params.id); return {}; });

  webdesk.route('POST', '/test', async (c) => {
    ownDevice(c);
    if (!delivery().on) throw err(400, 'Notifications are not set up.');
    await plugins.service('notify').test(c.user); return {};
  });

  webdesk.tool({
    name: 'notify_user', perm: 'read',
    description: 'Send the user a short message on their notification channel (Slack, Discord, phone, …), wherever they are. Use it when they asked to be told about something, or when a scheduled task finds a problem that needs them. Not for progress reports.',
    inputSchema: { type: 'object', properties: { message: { type: 'string', description: 'What happened and where, in one to three sentences' } }, required: ['message'] },
    async handler(c, a) {
      const text = String(a.message || '').trim().slice(0, 1500);
      if (!text) throw new Error('message is empty');
      if (c.via === 'schedule') return 'Noted. The user gets it when this task ends.';
      if (!delivery().on) throw new Error('The user has no notification channel set up. Tell them in your reply instead.');
      hooks.emit('agent.message', { user: c.user, text });
      return 'Sent.';
    },
  });

  watch.start((user, id) => webdesk.connection(user, id));
  tasks.start();
}
