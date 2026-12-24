// Recording sinks. Core code (terminals, desktops, agent runs) reports what happens here; plugins that
// called webdesk.recorder(sink) decide whether and how to store it. With no enabled sink nothing is
// recorded and every call returns null, so recording is entirely optional.
//   sink = { terminal?(ctx, { device, cols, rows, title }) -> { id, output(chunk), resize(c, r), close() } | null,
//            desktop?(ctx, { protocol, width, height })     -> { id, output(str), close() } | null,
//            agentRun?(key, { title, user, agent, via })     -> { id, event(e), idle(ms?), close() } | null,
//            records?(kind) -> boolean }                      kind: 'agent' | 'terminal' | 'desktop'
import * as hooks from './hooks.js';

const sinks = []; // { plugin, sink, on() }
export function register(plugin, sink, on) { sinks.push({ plugin, sink, on }); }
const live = () => sinks.filter((s) => s.on());
const fan = (hs) => (hs.length ? hs : null);

export function terminal(ctx, opts) {
  const hs = fan(live().map((s) => { try { return s.sink.terminal?.(ctx, opts); } catch (e) { console.warn('[record]', s.plugin, e.message); return null; } }).filter(Boolean));
  return hs && { id: hs[0].id, output: (d) => hs.forEach((h) => h.output(d)), resize: (c, r) => hs.forEach((h) => h.resize?.(c, r)), close: () => hs.forEach((h) => h.close()) };
}
export function desktop(ctx, opts) {
  const hs = fan(live().map((s) => { try { return s.sink.desktop?.(ctx, opts); } catch (e) { console.warn('[record]', s.plugin, e.message); return null; } }).filter(Boolean));
  return hs && { id: hs[0].id, output: (d) => hs.forEach((h) => h.output(d)), close: () => hs.forEach((h) => h.close()) };
}
// Agent runs also produce events for every plugin (agent.run.start / agent.run.end), recorded or not.
const runs = new Map(); // key -> combined run
export function agentRun(key, meta) {
  const have = runs.get(key);
  if (have) return have;
  const hs = live().map((s) => { try { return s.sink.agentRun?.(key, meta); } catch (e) { console.warn('[record]', s.plugin, e.message); return null; } }).filter(Boolean);
  const sum = { user: meta.user, title: meta.title, agent: meta.agent, via: meta.via, tools: 0, errors: 0, approvals: 0, declined: 0, connections: [], started: Date.now() };
  let timer = null, closed = false;
  const run = {
    hs, id: hs[0]?.id || null, via: meta.via,
    event(e) {
      if (e.t === 'tool') {
        sum.tools++; if (e.ok === false) sum.errors++; if (e.approval === 'user') sum.approvals++; if (e.approval === 'declined') sum.declined++;
        if (e.connection && !sum.connections.includes(e.connection.name)) sum.connections.push(e.connection.name);
      }
      hs.forEach((h) => h.event(e));
    },
    idle(ms = 10 * 60_000) { clearTimeout(timer); timer = setTimeout(() => run.close(), ms); timer.unref?.(); },
    close(extra) { if (closed) return; closed = true; clearTimeout(timer); runs.delete(key); hs.forEach((h) => h.close(extra)); hooks.emit('agent.run.end', { ...sum, id: run.id, ended: Date.now() }); },
  };
  runs.set(key, run);
  hooks.emit('agent.run.start', { user: meta.user, title: meta.title, agent: meta.agent, via: meta.via, id: run.id });
  return run;
}
/** Is this kind of session recorded right now (for the ● REC badge)? */
export const records = (kind) => live().some((s) => s.sink.records?.(kind));
