// Is a host answering on its port? A plain TCP connect from the gateway (the same path a session
// takes), cached for 30 s per host:port so listing devices stays fast. Used for SSH/RDP/VNC status.
import net from 'node:net';

const cache = new Map(); // "host:port" -> { at, v: Promise<boolean> }
const TTL = 30_000;

export function reachable(host, port, timeout = 2500) {
  host = String(host || '').trim(); port = Number(port);
  if (!host || !(port > 0 && port < 65536)) return Promise.resolve(false);
  const k = `${host}:${port}`, hit = cache.get(k);
  if (hit && Date.now() - hit.at < TTL) return hit.v;
  const v = new Promise((resolve) => {
    const s = net.connect({ host, port });
    const end = (ok) => { s.destroy(); resolve(ok); };
    s.setTimeout(timeout, () => end(false));
    s.once('connect', () => end(true));
    s.once('error', () => end(false));
  });
  if (cache.size > 1000) cache.clear();
  cache.set(k, { at: Date.now(), v });
  return v;
}
