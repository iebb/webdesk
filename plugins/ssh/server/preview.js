// Web apps that run on a host, or that the host can reach, shown in the browser (server/previews/ does the serving).
//   browser -> gateway: {t:'ports'} | {t:'open', address}
//   gateway -> browser: {t:'ready'} | {t:'ports', list:[{ address, name }]} | {t:'opened', id, address, path, origin}
//                       {t:'at', id, path} (a page was opened in the frame) | {t:'cert', id} (it is on another machine, and its certificate can't be verified)
//                       {t:'bad', message} (that address won't do) | {t:'error', message}
import net from 'node:net';
import { originOf } from '#server/previews/address.js';
import { register } from '#server/previews/gateway.js';
import { send } from './connect.js';
import { sq } from './terminal.js';
import { exec } from './tools.js';

const PORTS = `: webdesk-ports
export LC_ALL=C PATH="$PATH:/usr/sbin:/sbin"
if command -v ss >/dev/null 2>&1; then ss -ltnp
elif [ "$(uname -s)" = Linux ]; then netstat -ltnp
else lsof -nP -iTCP -sTCP:LISTEN; netstat -an -p tcp | grep LISTEN; fi 2>/dev/null | head -n 500`;
export const PORTS_COMMAND = `sh -c ${sq(PORTS)}`;

// Things that listen but have no web page: mail, databases, remote desktops, …
const NOT_WEB = new Set([21, 22, 23, 25, 53, 88, 110, 111, 135, 139, 143, 389, 445, 465, 548, 587, 636, 873, 993, 995, 1433, 1521, 2049, 3283, 3306, 3389, 4822, 5353, 5355, 5432, 5900, 6379, 6380, 9092, 11211, 21115, 21116, 21117, 21118, 21119, 27017]);
const SECURE = new Set([443, 8443, 9443, 8006, 10443]);

/** The listening ports in the output of ss, netstat or lsof that may be web apps: [{ address, name }]. */
export function parsePorts(text) {
  const found = new Map(); // port -> { host, name }
  for (const line of String(text).split('\n')) {
    const words = line.trim().split(/\s+/), lsof = /\sTCP\s+(\S+)\s+\(LISTEN\)/.exec(line);
    if (!lsof && !words.includes('LISTEN')) continue;
    const local = lsof ? lsof[1] : words.find((w) => /[:.]\d+$/.test(w)), m = local && /^(.*)[:.](\d+)$/.exec(local);
    if (!m) continue;
    const port = Number(m[2]), at = m[1].replace(/^\[|\]$/g, '').replace(/%.*$/, '').replace(/^::ffff:/, '');
    if (!port || port > 65535 || NOT_WEB.has(port)) continue;
    const host = ['', '*', '0.0.0.0', '::', '127.0.0.1', '::1'].includes(at) ? 'localhost' : at;
    const name = (lsof ? words[0].replace(/\\x20/g, ' ') : /\(\("([^"]+)"/.exec(line)?.[1] || /\s\d+\/([^\s:]+)/.exec(line)?.[1]) || '';
    const have = found.get(port);
    if (/^(sshd|systemd-resolve|cupsd|master)$/.test(name)) { found.set(port, null); continue; }
    if (have === null) continue;
    found.set(port, { host: have?.host === 'localhost' ? 'localhost' : host, name: have?.name || name });
  }
  return [...found].filter(([, v]) => v).map(([port, v]) => ({ address: `${SECURE.has(port) ? 'https://' : ''}${net.isIPv6(v.host) ? `[${v.host}]` : v.host}:${port}`, name: v.name, port }))
    .sort((a, b) => !!b.name - !!a.name || a.port - b.port).slice(0, 40).map(({ address, name }) => ({ address, name }));
}

/** What someone typed ("3000", "localhost:3000/admin", "https://10.0.0.5") -> { https, host, port, path }. */
export function parseAddress(text) {
  let s = String(text ?? '').trim();
  if (/^:?\d+(?=$|[/?#])/.test(s)) s = 'localhost:' + s.replace(/^:/, '');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = (SECURE.has(Number(/^[^/?#]*:(\d+)/.exec(s)?.[1])) ? 'https://' : 'http://') + s;
  let u; try { u = new URL(s); } catch { u = null; }
  if (!u || !/^https?:$/.test(u.protocol) || !u.hostname) throw new Error('Type a port, or an address such as localhost:3000.');
  const https = u.protocol === 'https:';
  return { https, host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || (https ? 443 : 80), path: u.pathname + u.search + u.hash };
}

const forward = (conn, { host, port }) => new Promise((resolve, reject) => {
  conn.forwardOut('127.0.0.1', 0, host, port, (e, stream) => {
    if (!e) return resolve(stream);
    // 1: the SSH server forbids it. Otherwise the app didn't answer.
    reject(new Error(e.reason === 1 ? 'The SSH server does not allow this connection (AllowTcpForwarding or PermitOpen in its settings).' : `Nothing answers at ${host}:${port}. Start the app, then reload this page.`));
  });
});

export function servePreview(ctx, ws, conn) {
  const open = new Map(); // address -> preview
  const ports = () => exec(conn, PORTS_COMMAND, { timeoutS: 15 }).then((r) => send(ws, { t: 'ports', list: parsePorts(r.stdout) }), () => send(ws, { t: 'ports', list: [] }));
  ws.on('close', () => { for (const p of open.values()) p.close(); open.clear(); });
  ws.on('message', (d, bin) => {
    if (bin) return;
    let m; try { m = JSON.parse(d); } catch { return; }
    if (m.t === 'ports') return void ports();
    if (m.t !== 'open') return;
    try {
      const target = parseAddress(String(m.address).slice(0, 2000)), key = `${target.https}|${target.host}|${target.port}`;
      if (!open.has(key)) {
        let id = '';
        const p = register({ user: ctx.session.user, session: ctx.session.csrf, shared: ctx.session.publicMode, scope: ctx.upstream.id, target, connect: () => forward(conn, target),
          onVisit: (path) => send(ws, { t: 'at', id, path }), onCert: (ok) => { if (!ok && !/^(localhost|127\.|::1$)/.test(target.host)) send(ws, { t: 'cert', id }); } });
        id = p.id; open.set(key, p); ctx.log('preview opened');
      }
      send(ws, { t: 'opened', id: open.get(key).id, address: open.get(key).address, path: target.path, origin: originOf(open.get(key).id) });
    } catch (e) { send(ws, { t: 'bad', message: e.message }); }
  });
  send(ws, { t: 'ready' });
  ports();
}
