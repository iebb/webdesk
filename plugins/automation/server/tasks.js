// Scheduled agent tasks: a prompt that runs by itself, with the connections and permissions the user chose.
//   task: { id, name, prompt, connections: [ids], exec, files, when (schedule.js), send: 'attention' | 'always' | 'never',
//           on, created, next, running, runs: [{ at, ms, status: 'ok' | 'attention' | 'failed' | 'missed', text, run }] }
import crypto from 'node:crypto';
import { resolve, runUnattended } from '#server/assistant/index.js';
import * as hooks from '#server/core/hooks.js';
import { Upstreams, Users } from '#server/core/store.js';
import { cleanWhen, next } from './schedule.js';
import * as store from './store.js';

const MAX_TASKS = 30, KEEP_RUNS = 20, AT_ONCE = 2, TOO_LATE = 3_600_000, TIME_LIMIT = 15 * 60_000;
const err = (status, message, extra) => Object.assign(new Error(message), { status, extra });
const running = new Map(); // task id -> { user, abort }
const line = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const find = (user, id) => { const t = store.of(user).tasks.find((x) => x.id === id); if (!t) throw err(404, 'This task no longer exists.'); return t; };
let adminsOnly = () => false; // the plugin's setting
/** May this user's tasks run? Asked every time: the setting, or their role, can change after a task was saved. */
export const may = (user) => !adminsOnly() || Users.isAdmin(Users.get(user));
const needMay = (user) => { if (!may(user)) throw err(403, 'Only admins may schedule tasks on this gateway.'); };
export const view = (t) => ({ ...t, running: running.has(t.id) });
export const list = (user) => store.of(user).tasks.map(view);

export function save(user, b) {
  needMay(user);
  const d = store.of(user), name = line(b.name, 80), prompt = String(b.prompt ?? '').trim().slice(0, 8000);
  if (!name || !prompt) throw err(400, 'Give the task a name, and say what to do.');
  const mine = new Set(Upstreams.listFor(user).map((u) => u.id)), connections = [...new Set((Array.isArray(b.connections) ? b.connections : []).map(String))].filter((id) => mine.has(id));
  if ((b.exec || b.files) && !connections.length) throw err(400, 'Pick the connections this task may use.');
  const t = { name, prompt, connections, exec: !!b.exec, files: !!b.files, when: cleanWhen(b.when), send: ['attention', 'always', 'never'].includes(b.send) ? b.send : 'attention' };
  let old = b.id ? find(user, b.id) : null;
  if (old) Object.assign(old, t);
  else { if (d.tasks.length >= MAX_TASKS) throw err(400, `At most ${MAX_TASKS} tasks.`); d.tasks.push(old = { id: crypto.randomBytes(6).toString('hex'), ...t, on: true, created: Date.now(), runs: [] }); }
  old.next = old.on ? next(old.when, Date.now()) : null;
  store.save(user);
  return view(old);
}
export function turn(user, id, on) { if (on) needMay(user); const t = find(user, id); t.on = !!on; t.next = t.on ? next(t.when, Date.now()) : null; store.save(user); return view(t); }
export function remove(user, id) { find(user, id); running.get(id)?.abort.abort(); const d = store.of(user); d.tasks = d.tasks.filter((t) => t.id !== id); store.save(user); }
export function runNow(user, id) {
  needMay(user);
  const t = find(user, id), r = resolve(user);
  if (r.error) throw err(400, r.error);
  if (running.has(id)) throw err(409, 'This task is running already.');
  if (running.size >= AT_ONCE) throw err(409, 'Other tasks are running. Try again in a few minutes.');
  run(user, t); return view(t);
}

function note(user, t, result) {
  if (!store.has(user, t)) return; // removed meanwhile
  t.runs = [result, ...t.runs].slice(0, KEEP_RUNS);
  store.save(user);
}
async function run(user, t) {
  const abort = new AbortController(); running.set(t.id, { user, abort });
  const at = Date.now(); let r;
  try {
    const left = t.connections.filter((id) => Upstreams.get(id, user));
    if (t.connections.length && !left.length) r = { text: '', messages: [], error: 'The connections of this task are gone. Edit the task to pick others.', run: null };
    else r = await runUnattended(user, { ...t, connections: left, timeoutMs: TIME_LIMIT, signal: abort.signal });
  } catch (e) { r = { text: '', messages: [], error: e.message, run: null }; }
  running.delete(t.id);
  const status = r.error ? 'failed' : r.messages.length ? 'attention' : 'ok';
  const text = [...r.messages, r.error, !r.messages.length && !r.error ? r.text : ''].filter(Boolean).join('\n\n').slice(0, 4000);
  note(user, t, { at, ms: Date.now() - at, status, text, report: r.text.slice(0, 4000), run: r.run });
  if (abort.signal.aborted) return; // someone stopped it: no news
  if (t.send === 'always' || (t.send === 'attention' && status !== 'ok')) hooks.emit('task.done', { user, task: { id: t.id, name: t.name }, status, text, run: r.run });
}

/** Stop what runs now, for one user or everyone. */
export function stop(user) { for (const r of running.values()) if (!user || r.user === user) r.abort.abort(); }

let wasOff = false; // the plugin was turned off until now: what was due then is not made up for
export function tick(now = Date.now()) {
  for (const user of store.users()) for (const t of store.of(user).tasks) {
    if (!t.on || !t.next || t.next > now || running.has(t.id)) continue;
    const late = now - t.next > TOO_LATE; // webdesk was off at that time
    const skip = wasOff || !may(user);
    if (!late && !skip && running.size >= AT_ONCE) continue; // its turn comes
    t.next = next(t.when, now);
    if (skip) { store.save(user); continue; }
    if (late) note(user, t, { at: now, ms: 0, status: 'missed', text: '', report: '', run: null }); else { store.save(user); run(user, t); }
  }
}
export function start(webdesk) {
  adminsOnly = () => !!webdesk.getSettings().tasksAdminsOnly; wasOff = !webdesk.enabled();
  webdesk.every(Number(process.env.WEBDESK_TASK_EVERY_MS) || 20_000, () => { tick(); wasOff = false; });
  webdesk.onTurnOff(() => { wasOff = true; stop(); });
  webdesk.on('user.remove', (e) => { stop(e.user); store.remove(e.user); }, { always: true });
}
