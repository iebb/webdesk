// Browser-side WebSocket keep-alive for plugin viewers. Proxies such as Cloudflare close sockets
// that carry no traffic for ~100 s; the gateway already pings, and this sends a tiny {"t":"ping"}
// every 25 s from the browser too. Servers ignore it. Returns a stop function.
export function keepAlive(ws, everyMs = 25_000) {
  const t = setInterval(() => { if (ws.readyState === 1) { try { ws.send('{"t":"ping"}'); } catch { /* closing */ } } else if (ws.readyState > 1) clearInterval(t); }, everyMs);
  ws.addEventListener('close', () => clearInterval(t));
  return () => clearInterval(t);
}
