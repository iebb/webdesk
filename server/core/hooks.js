// Gateway events plugins can subscribe to with webdesk.on(name, fn). Handlers run async;
// errors are logged and never break the gateway.
//   auth.login        { user, method, ip, ua }
//   auth.logout       { user, all }
//   user.remove       { user }                                     the account is gone; delete what you keep for it
//   session.open      { user, owner, upstream: { id, kind, name }, deviceId, action }   (owner != user for shared connections)
//   session.close     { user, upstream: { id, kind, name }, deviceId, action, durationMs }
//   agent.call        { user, owner?, token, tool, connection, ok }
//   upstream.create   { user, upstream }      upstream.update   { user, upstream }      upstream.delete   { user, upstream }
//   agent.message     { user, text }                               an agent has something to tell the user
//   alert             { user, state: 'open' | 'over', upstream, rule, subject, value, limit, text }   a watched server has a problem
//   task.done         { user, task: { id, name }, status, text, run }   a scheduled task has something to report
//   agent.approval    { user, tool, connection?, input, via }   an agent is waiting for the user to approve a step
//   agent.run.start   { user, title, agent, via, id }
//   agent.run.end     { user, title, agent, via, id, tools, errors, approvals, declined, connections, started, ended }
export const EVENTS = ['alert', 'task.done', 'agent.message', 'agent.approval', 'agent.run.start', 'agent.run.end', 'agent.call', 'auth.login', 'auth.logout', 'user.remove', 'session.open', 'session.close', 'upstream.create', 'upstream.update', 'upstream.delete'];
const handlers = new Map();

/** active: asked before every event; a plugin that is turned off hears nothing. */
export function on(event, fn, owner = 'core', active = () => true) {
  if (!EVENTS.includes(event)) throw new Error(`unknown event ${event}; known: ${EVENTS.join(', ')}`);
  if (!handlers.has(event)) handlers.set(event, []);
  handlers.get(event).push({ fn, owner, active });
}
export function emit(event, payload) {
  for (const { fn, owner, active } of handlers.get(event) || []) {
    if (!active()) continue;
    Promise.resolve().then(() => fn(payload)).catch((e) => console.warn(`[hooks] ${owner} ${event}: ${e.message}`));
  }
}
