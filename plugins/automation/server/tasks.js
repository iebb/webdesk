// Scheduled agent tasks: a prompt that runs by itself, with the connections and permissions the user chose.
//   task: { id, name, prompt, connections: [ids], exec, files, when (schedule.js), send: 'attention' | 'always' | 'never',
//           on, created, next, running, runs: [{ at, ms, status: 'ok' | 'attention' | 'failed' | 'missed', text, run }] }
import crypto from 'node:crypto';
import { resolve, runUnattended } from '#server/assistant/index.js';
import * as hooks from '#server/core/hooks.js';
import { Upstreams } from '#server/core/store.js';
import { cleanWhen, next } from './schedule.js';
import * as store from './store.js';

const MAX_TASKS = 30, KEEP_RUNS = 20, AT_ONCE = 2, TOO_LATE = 3_600_000, TIME_LIMIT = 15 * 60_000;
const err = (status, message, extra) => Object.assign(new Error(message), { status, extra });
const running = new Set(); // task ids
const line = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const find = (user, id) => { const t = store.of(user).tasks.find((x) => x.id === id); if (!t) throw err(404, 'This task no longer exists.'); return t; };
export const view = (t) => ({ ...t, running: running.has(t.id) });
export const list = (user) => store.of(user).tasks.map(view);

export function save(user, b) {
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
export function turn(user, id, on) { const t = find(user, id); t.on = !!on; t.next = t.on ? next(t.when, Date.now()) : null; store.save(user); return view(t); }
export function remove(user, id) { find(user, id); const d = store.of(user); d.tasks = d.tasks.filter((t) => t.id !== id); store.save(user); }
export function runNow(user, id) {
  const t = find(user, id), r = resolve(user);
  if (r.error) throw err(400, r.error);
  if (running.has(id)) throw err(409, 'This task is running already.');
  if (running.size >= AT_ONCE) throw err(409, 'Other tasks are running. Try again in a few minutes.');
  run(user, t); return view(t);
}

function note(user, t, result) {
  if (!store.of(user).tasks.includes(t)) return; // removed meanwhile
  t.runs = [result, ...t.runs].slice(0, KEEP_RUNS);
  store.save(user);
}
async function run(user, t) {
  running.add(t.id);
  const at = Date.now(); let r;
  try {
    const left = t.connections.filter((id) => Upstreams.get(id, user));
    if (t.connections.length && !left.length) r = { text: '', messages: [], error: 'The connections of this task are gone. Edit the task to pick others.', run: null };
    else r = await runUnattended(user, { ...t, connections: left, timeoutMs: TIME_LIMIT });
  } catch (e) { r = { text: '', messages: [], error: e.message, run: null }; }
  running.delete(t.id);
  const status = r.error ? 'failed' : r.messages.length ? 'attention' : 'ok';
  const text = [...r.messages, r.error, !r.messages.length && !r.error ? r.text : ''].filter(Boolean).join('\n\n').slice(0, 4000);
  note(user, t, { at, ms: Date.now() - at, status, text, report: r.text.slice(0, 4000), run: r.run });
  if (t.send === 'always' || (t.send === 'attention' && status !== 'ok')) hooks.emit('task.done', { user, task: { id: t.id, name: t.name }, status, text, run: r.run });
}

export function tick(now = Date.now()) {
  for (const user of store.users()) for (const t of store.of(user).tasks) {
    if (!t.on || !t.next || t.next > now || running.has(t.id)) continue;
    const late = now - t.next > TOO_LATE; // webdesk was off at that time
    if (!late && running.size >= AT_ONCE) continue; // its turn comes
    t.next = next(t.when, now);
    if (late) note(user, t, { at: now, ms: 0, status: 'missed', text: '', report: '', run: null }); else { store.save(user); run(user, t); }
  }
}
export const start = () => setInterval(() => { try { tick(); } catch (e) { console.warn('[automation]', e.message); } }, Number(process.env.WEBDESK_TASK_EVERY_MS) || 20_000).unref();
