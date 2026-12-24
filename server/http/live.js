// The open WebSockets of each web session, so signing out (or switching to shared mode) can close them.
const live = new Map(); // sid -> Set<ws>

export function track(s, ws) {
  ws._wrUser = s.user;
  // What goes wrong on one socket ends that socket. Without this, a garbled message or a mistake in a handler would stop webdesk.
  ws.on('error', (e) => console.warn('[ws] closed:', e.message));
  const emit = ws.emit;
  ws.emit = (...a) => { try { return emit.apply(ws, a); } catch (e) { console.error('[ws]', e); if (ws.readyState <= 1) ws.close(1011, 'Gateway error'); return true; } };
  if (!live.has(s.sid)) live.set(s.sid, new Set());
  live.get(s.sid).add(ws);
  ws.on('close', () => live.get(s.sid)?.delete(ws));
}
export function closeSession(sid, code, why) { for (const w of live.get(sid) || []) w.close(code, why); }
export function closeUser(user, code, why) { for (const set of live.values()) for (const w of set) if (w._wrUser === user) w.close(code, why); }
/** Close the sessions of a plugin that was turned off. (ws._wrPlugin is set in sockets.js.) */
export function closePlugin(id, code, why) { for (const set of live.values()) for (const w of set) if (w._wrPlugin === id) w.close(code, why); }
/** Close the sockets of web sessions that are no longer alive. */
export function sweep(alive) {
  for (const sid of [...live.keys()]) if (!alive(sid)) { closeSession(sid, 4401, 'Session expired'); live.delete(sid); }
}
