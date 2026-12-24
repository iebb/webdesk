// Checks the watched connections once a minute and reports what changed (rules.js). An SSH host is reached over
// one connection that stays open, so its login log doesn't fill up; anything else only has to answer on its port.
// People who watch the same connection share the check.
import * as hooks from '#server/core/hooks.js';
import { Upstreams } from '#server/core/store.js';
import { findings, message, step } from './rules.js';
import * as store from './store.js';

const EVERY = Number(process.env.WEBDESK_ALERT_EVERY_MS) || 60_000, ANSWER_MS = 30_000, MAX_HISTORY = 100, AT_ONCE = 8;
const hosts = new Map();  // connection id -> an open watch from the plugin's adapter: { sample(), close() }
const latest = new Map(); // connection id -> { at, ...result }, for the page
const counts = new Map(); // "user|connection" -> what rules.step keeps
let webdesk = null, busy = false; // webdesk: the plugin's API, from start()

/** Can this kind of connection be watched, and does it give figures or only up/down? */
export const kindOfWatch = (adapter) => (typeof adapter?.watch === 'function' ? 'figures' : adapter?.probes ? 'port' : null);
export const latestOf = (id) => latest.get(id) || null;

const inTime = (p) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('No answer in time.')), ANSWER_MS); })]).finally(() => clearTimeout(t)); };
export function drop(id) { try { hosts.get(id)?.close(); } catch { /* closed */ } hosts.delete(id); }

async function look(ctx, adapter) {
  const id = ctx.upstream.id;
  if (kindOfWatch(adapter) === 'port') {
    const [d] = await adapter.listDevices(ctx);
    return d?.online === false ? { down: 'it does not answer.' } : {};
  }
  // A watch that broke is replaced at once: only when that fails too is the host down.
  for (let fresh = false; ;) {
    if (!hosts.has(id)) {
      fresh = true;
      try { hosts.set(id, await adapter.watch(ctx)); } catch (e) { return e.unreachable ? { down: e.message } : { problem: e.message }; }
    }
    try { return { sample: await inTime(hosts.get(id).sample()) }; } catch (e) { drop(id); if (fresh) return { down: e.message }; }
  }
}

function report(user, u, result) {
  const d = store.of(user), key = `${user}|${u.id}`, watch = d.watches[u.id];
  if (!counts.has(key)) counts.set(key, {});
  const mine = Object.fromEntries(Object.values(d.open).filter((p) => p.connection === u.id).map((p) => [p.key, p]));
  const { opened, closed } = step(counts.get(key), mine, findings(watch, result), !!(result.down || result.problem));
  const tell = (p, over) => hooks.emit('alert', { user, state: over ? 'over' : 'open', upstream: { id: u.id, kind: u.kind, name: u.name }, rule: p.rule, subject: p.subject, value: p.value, limit: p.limit, text: message(u.name, p, over) });
  for (const f of opened) { const p = { ...f, bad: undefined, connection: u.id, name: u.name, at: Date.now() }; d.open[`${u.id}|${f.key}`] = p; tell(p, false); }
  for (const k of closed) { const p = { ...mine[k], ended: Date.now() }; delete d.open[`${u.id}|${k}`]; d.history = [p, ...d.history].slice(0, MAX_HISTORY); tell(p, true); }
  if (opened.length || closed.length) store.note(user);
}

/** Stop watching: forget the open problems too. */
export function forget(user, id) {
  const d = store.of(user); delete d.watches[id]; counts.delete(`${user}|${id}`);
  for (const [k, p] of Object.entries(d.open)) if (p.connection === id) delete d.open[k];
  store.save(user);
}

export async function tick() {
  if (busy || !webdesk.enabled()) return; busy = true;
  try {
    const jobs = new Map(); // connection id -> [user]
    for (const user of store.users()) for (const id of Object.keys(store.of(user).watches)) {
      if (!Upstreams.get(id, user)) { forget(user, id); continue; } // deleted, or no longer shared with them
      if (!jobs.has(id)) jobs.set(id, []);
      jobs.get(id).push(user);
    }
    for (const id of [...hosts.keys()]) if (!jobs.has(id)) drop(id);
    for (const id of [...latest.keys()]) if (!jobs.has(id)) latest.delete(id);
    const list = [...jobs];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let j; webdesk.enabled() && (j = list.shift());) {
        const [id, users] = j; let r, u;
        try { const { ctx, adapter } = webdesk.connection(users[0], id); u = ctx.upstream; if (!kindOfWatch(adapter)) continue; r = await look(ctx, adapter); }
        catch (e) { if (e.status !== 503) console.warn('[automation] check failed:', e.message); continue; } // its plugin is turned off
        if (!webdesk.enabled()) return;
        latest.set(id, { at: Date.now(), ...r });
        for (const user of users) if (store.of(user).watches[id]) report(user, u, r);
      }
    }));
  } finally { busy = false; if (!webdesk.enabled()) stop(); }
}
/** Close every connection this keeps open. */
export function stop() { for (const id of [...hosts.keys()]) drop(id); latest.clear(); counts.clear(); }

export function start(api) {
  webdesk = api;
  webdesk.on('upstream.update', (e) => drop(e.upstream.id)); // its address or key may be another one now
  webdesk.on('user.remove', (e) => { for (const k of [...counts.keys()]) if (k.startsWith(e.user + '|')) counts.delete(k); }, { always: true });
  webdesk.every(EVERY, tick);
  webdesk.onTurnOff(stop);
}
