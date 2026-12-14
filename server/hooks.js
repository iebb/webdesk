// Gateway events plugins can subscribe to with webdesk.on(name, fn). Handlers run async;
// errors are logged and never break the gateway.
//   auth.login        { user, method, ip, ua }
//   auth.logout       { user, all }
//   session.open      { user, owner, upstream: { id, kind, name }, deviceId, action }   (owner != user for shared connections)
//   session.close     { user, upstream: { id, kind, name }, deviceId, action, durationMs }
//   agent.call        { user, owner?, token, tool, connection, ok }
//   upstream.create   { user, upstream }      upstream.update   { user, upstream }      upstream.delete   { user, upstream }
export const EVENTS = ['agent.call', 'auth.login', 'auth.logout', 'session.open', 'session.close', 'upstream.create', 'upstream.update', 'upstream.delete'];
const handlers = new Map();

export function on(event, fn, owner = 'core') {
  if (!EVENTS.includes(event)) throw new Error(`unknown event ${event}; known: ${EVENTS.join(', ')}`);
  if (!handlers.has(event)) handlers.set(event, []);
  handlers.get(event).push({ fn, owner });
}
export function emit(event, payload) {
  for (const { fn, owner } of handlers.get(event) || []) {
    Promise.resolve().then(() => fn(payload)).catch((e) => console.warn(`[hooks] ${owner} ${event}: ${e.message}`));
  }
}
