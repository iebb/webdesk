// Notifications plugin (off by default). Subscribes to gateway events and posts them to a webhook, so
// you don't have to keep a tab open while agents work:
//   agent.approval   an agent is waiting for you to approve a command or file change
//   agent.run.end    an agent run finished (all runs, or only runs with failures)
//   alert            a watched server has a problem, or it is over     (plugins/automation)
//   task.done        a scheduled agent task has something to report    (plugins/automation)
//   agent.message    an agent used its notify_user tool
//   auth.login       someone signed in
// Formats: Slack (incoming webhook), Discord (webhook), ntfy (the phone app: a topic address) or plain JSON. Secrets in tool inputs are not
// sent: only the tool name, connection and a short command preview. outbox.js keeps a message until it got through.
import { JsonFile, seal, unseal } from '#server/core/store.js';
import { outbox } from './outbox.js';

const FORMATS = { slack: 'Slack', discord: 'Discord', ntfy: 'ntfy (phone app)', json: 'Plain JSON' };

export function format(kind, text, event) {
  if (kind === 'slack') return { text };
  if (kind === 'discord') return { content: text.slice(0, 1900) };
  return { text, event };
}

const ADDRESS = /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)[:/])/;
/** The request that delivers a message. */
export function request(kind, text, event) {
  if (kind === 'ntfy') return { headers: { 'Content-Type': 'text/plain; charset=utf-8', Title: 'webdesk' }, body: text.slice(0, 3900) };
  return { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(format(kind, text, event)) };
}

export default function setup(webdesk) {
  webdesk.settings([
    { key: 'url', label: 'Webhook URL (https)', type: 'password', secret: true },
    { key: 'format', label: 'Format', type: 'select', options: Object.entries(FORMATS).map(([value, label]) => ({ value, label })), default: 'slack' },
    { key: 'approvals', label: 'When an agent waits for approval', type: 'checkbox', default: true },
    { key: 'runs', label: 'When an agent run finishes', type: 'select', options: [{ value: 'failed', label: 'Only runs with failures' }, { value: 'all', label: 'Every run' }, { value: 'off', label: 'Never' }], default: 'failed' },
    { key: 'alerts', label: 'When a watched server has a problem, and when it is over', type: 'checkbox', default: true },
    { key: 'tasks', label: 'When a scheduled task has something to report', type: 'checkbox', default: true },
    { key: 'logins', label: 'When someone signs in', type: 'checkbox', default: false },
    { key: 'baseUrl', label: 'Link back to (default: WEBREMOTE_PUBLIC_URL)', type: 'text', default: '' },
  ]);
  const cfg = () => webdesk.getSettings();
  const base = () => String(cfg().baseUrl || process.env.WEBREMOTE_PUBLIC_URL || '').replace(/\/$/, '');
  const kindOf = (c) => (Object.hasOwn(FORMATS, c.format) ? c.format : 'slack');
  async function deliver(text, event) {
    const c = cfg(), r = await fetch(c.url, { method: 'POST', ...request(kindOf(c), text, event), signal: AbortSignal.timeout(8000), redirect: 'error' });
    if (r.ok) return;
    throw Object.assign(new Error(`it answered with ${r.status}`), { refused: [400, 413, 422].includes(r.status), after: Math.min(3600, Number(r.headers.get('retry-after')) || 0) * 1000 });
  }
  const reason = (e) => (e.name === 'TimeoutError' ? 'no answer in time' : e.cause?.code || e.cause?.message || e.message);
  // What waits is sealed on disk: messages name people, servers and commands.
  const file = new JsonFile('notify.json', {});
  const box = outbox({
    deliver: (text, event) => deliver(text, event).catch((e) => { throw Object.assign(new Error(reason(e)), { refused: e.refused, after: e.after }); }),
    load: () => { try { return file.data.waiting && webdesk.enabled() ? unseal(file.data.waiting, 'notify').list || [] : []; } catch { return []; } },
    save: (list) => { file.data = list.length ? { waiting: seal({ list }, 'notify') } : {}; file.trySave(); },
    log: webdesk.log, base: Number(process.env.WEBDESK_NOTIFY_RETRY_MS) || 5000,
  });
  const post = (text, event) => { if (ADDRESS.test(cfg().url || '')) box.push(text, event); };
  const preview = (i) => { const c = i && (i.command || i.path || i.url); return c ? ' `' + String(c).replace(/`/g, "'").slice(0, 120) + '`' : ''; };
  webdesk.on('agent.approval', (e) => { if (cfg().approvals) post(`⏳ ${e.user}: an agent wants to run ${e.tool}${e.connection ? ' on ' + e.connection : ''}${preview(e.input)}. Approve or decline in webdesk${base() ? ': ' + base() : ''}.`, { type: 'agent.approval', user: e.user, tool: e.tool, connection: e.connection }); });
  webdesk.on('agent.run.end', (e) => {
    if (e.via === 'schedule') return; // task.done says how it went
    const mode = cfg().runs || 'failed';
    if (mode === 'off' || (mode === 'failed' && !e.errors) || !e.tools) return;
    const link = base() && e.id ? ` ${base()}/activity/${e.id}` : '';
    post(`${e.errors ? '⚠️' : '✅'} ${e.user} · ${e.agent || 'agent'}: “${String(e.title || '').slice(0, 120)}” — ${e.tools} step(s)${e.errors ? `, ${e.errors} failed` : ''}${e.connections?.length ? ' on ' + e.connections.join(', ') : ''}.${link}`, { type: 'agent.run.end', ...e });
  });
  // Several servers at once (a network that went away) make one message.
  let batch = [], timer = null;
  webdesk.onTurnOff(() => { clearTimeout(timer); batch = []; box.clear(); });
  webdesk.on('alert', (e) => {
    if (!cfg().alerts) return;
    batch.push(e); clearTimeout(timer);
    timer = setTimeout(() => { const all = batch; batch = []; post([...all.map((x) => x.text), base() ? `${base()}/automation` : ''].filter(Boolean).join('\n'), { type: 'alert', alerts: all }); }, 2000);
  });
  webdesk.on('task.done', (e) => {
    if (!cfg().tasks) return;
    post(`${{ ok: '✅', attention: '👀', failed: '⚠️' }[e.status] || '•'} ${e.task.name}${e.status === 'failed' ? ' failed' : ''}: ${e.text.slice(0, 1500)}${base() ? `\n${base()}/automation/tasks/${e.task.id}` : ''}`, { type: 'task.done', ...e });
  });
  webdesk.on('agent.message', (e) => post(`💬 ${e.user}'s agent: ${e.text}`, { type: 'agent.message', ...e }));
  webdesk.on('auth.login', (e) => { if (cfg().logins) post(`🔑 ${e.user} signed in (${e.method}).`, { type: 'auth.login', user: e.user, method: e.method }); });
  webdesk.provide('notify', {
    /** Is there somewhere to send messages, what is it, and why does it not work right now ('' if it does)? */
    status: () => ({ on: ADDRESS.test(cfg().url || ''), target: FORMATS[kindOf(cfg())], problem: box.status().problem }),
    async test(user) {
      try { await deliver(`👋 Test message from webdesk, sent by ${user}.`, { type: 'test', user }); } catch (e) { throw Object.assign(new Error(`The message could not be sent: ${reason(e)}`), { status: 502 }); }
      box.now(); // it works again: send what is waiting
    },
  });
}
