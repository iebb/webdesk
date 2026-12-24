// WebSockets: /ws/session/<upstreamId>/<deviceId>, /ws/proxy/<upstreamId>/<name>, /ws/assistant
import { WebSocketServer } from 'ws';
import * as plugins from '../plugins/host.js';
import * as hooks from '../core/hooks.js';
import * as assistant from '../assistant/index.js';
import * as auth from '../auth/sessions.js';
import * as live from './live.js';
import { urlOf } from './io.js';
import { decode } from './router.js';
import { idOf as previewOf } from '../previews/address.js';
import { serveUpgrade } from '../previews/gateway.js';
import { ctxFor } from '../core/connections.js';
import { Upstreams } from '../core/store.js';

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 << 20, handleProtocols: (p) => (p.has('guacamole') ? 'guacamole' : false) });

export function attachSockets(server) {
  server.on('upgrade', onUpgrade);
  setInterval(keepAlive, 30_000).unref();
  // Close remote sessions once their web session has expired.
  setInterval(() => live.sweep((sid) => !!auth.sessionOf({ headers: { cookie: `__Host-wr=${sid}; wr=${sid}` } }, false)), 30_000).unref();
}

function onUpgrade(req, socket, head) {
  socket.on('error', () => socket.destroy()); // the line broke; without this it would stop webdesk
  if (previewOf(req) !== null) return serveUpgrade(req, socket, head);
  const reject = (code, why) => { socket.end(`HTTP/1.1 ${code} ${why}\r\n\r\n`); };
  const url = urlOf(req);
  if (!url) return reject(400, 'Bad Request');
  const [, ws0, type, id, rest] = url.pathname.split('/');
  const s = auth.sessionOf(req);
  if (ws0 !== 'ws' || !['session', 'proxy', 'assistant'].includes(type)) return reject(404, 'Not Found');
  if (!s) return reject(401, 'Unauthorized');
  if (!auth.originOk(req)) return reject(403, 'Forbidden');
  if (type === 'assistant') {
    return wss.handleUpgrade(req, socket, head, (ws) => {
      live.track(s, ws);
      assistant.handleSocket(ws, s, {}).catch((e) => { console.error('[assistant]', e.message); ws.close(1011); });
    });
  }
  const u = Upstreams.get(id, s.user);
  const a = u && plugins.protocol(u.kind);
  const fn = a && (type === 'session' ? a.wsSession : a.wsProxy);
  if (!fn) return reject(404, 'Not Found');
  wss.handleUpgrade(req, socket, head, (ws) => {
    live.track(s, ws); ws._wrPlugin = a.plugin;
    let lastTouch = 0;
    ws.on('message', () => { if (Date.now() - lastTouch > 30_000) { lastTouch = Date.now(); auth.sessionOf(req); } }); // input keeps the web session alive
    const name = decode(rest || '');
    const opts = type === 'session' ? { deviceId: name, query: url.searchParams, action: url.searchParams.get('mode') || a.defaultAction } : { name, query: url.searchParams };
    if (type === 'session') {
      const ev = { user: s.user, owner: u.owner, upstream: { id: u.id, kind: u.kind, name: u.name }, deviceId: name, action: opts.action };
      if (u.owner !== s.user) console.log(`[share] ${s.user} opened ${u.kind}:${u.id} (owned by ${u.owner}) ${opts.action}`);
      const t0 = Date.now();
      hooks.emit('session.open', ev);
      ws.on('close', () => hooks.emit('session.close', { ...ev, durationMs: Date.now() - t0 }));
    }
    Promise.resolve(fn.call(a, ctxFor(u, s), ws, opts)).catch((e) => { console.error(`[ws ${u.kind}]`, e.message); if (ws.readyState <= 1) ws.close(1011, 'Gateway error'); });
  });
}

// Keep-alive: proxies such as Cloudflare close WebSockets after ~100 s without traffic (an idle
// terminal), so ping every 30 s; a socket that misses two pings in a row is dead and is dropped.
function keepAlive() {
  for (const ws of wss.clients) {
    if (ws._wrMissed >= 2) { ws.terminate(); continue; }
    ws._wrMissed = (ws._wrMissed || 0) + 1;
    if (!ws._wrPong) { ws._wrPong = true; ws.on('pong', () => { ws._wrMissed = 0; }); }
    try { ws.ping(); } catch {}
  }
}
