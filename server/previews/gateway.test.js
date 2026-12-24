// The preview gateway end to end: a real webdesk server, real apps, and requests made the way a browser makes them.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import WebSocket, { WebSocketServer } from 'ws';

process.env.WEBREMOTE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-prev-'));
process.env.WEBREMOTE_PUBLIC_URL = 'https://desk.example.com';
process.env.WEBDESK_PREVIEW_URL = 'https://*.example.com';
const address = await import('./address.js');
const gateway = await import('./gateway.js');

const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const servers = [];
// webdesk's front door, as in server/index.js and http/sockets.js
const front = http.createServer((q, s) => (address.idOf(q) !== null ? gateway.serve(q, s) : s.end('webdesk itself')));
front.on('upgrade', (q, s, h) => (address.idOf(q) !== null ? gateway.serveUpgrade(q, s, h) : s.destroy()));
const port = await listen(front); servers.push(front);
test.after(() => { for (const s of servers) { s.close(); s.closeAllConnections?.(); } });

const get = (host, p = '/', { headers = {}, method = 'GET', body } = {}) => new Promise((resolve, reject) => {
  const q = http.request({ port, host: '127.0.0.1', path: p, method, headers: { host, ...headers } }, (r) => { let s = ''; r.setEncoding('utf8'); r.on('data', (d) => { s += d; }).on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: s })); });
  q.on('error', reject); q.end(body);
});
let n = 0;
async function app(handler, extra = {}) {
  const s = (extra.tls ? https.createServer(extra.tls, handler) : http.createServer(handler)), p = await listen(s); servers.push(s);
  const session = extra.session || 'session-' + ++n, dials = { n: 0 };
  const pv = gateway.register({ user: 'ann', session, shared: false, scope: 'c1', target: { https: !!extra.tls, host: 'localhost', port: p }, connect: async () => { dials.n++; return net.connect(p, '127.0.0.1'); }, ...extra.opts });
  return { ...pv, port: p, session, dials, server: s, host: pv.id + '.example.com' };
}
/** Go through the ticket, as a browser does -> the cookie. */
async function enter(a, { frame = false, path: to = '/' } = {}) {
  const u = new URL(gateway.ticketUrl({ id: a.id, session: a.session, frame, path: to }));
  const r = await get(u.host, u.pathname + u.search);
  assert.equal(r.status, 302, r.body);
  return { cookie: r.headers['set-cookie'][0].split(';')[0], set: r.headers['set-cookie'][0], to: r.headers.location, url: u };
}
const echo = (q, s) => { let b = ''; q.on('data', (d) => { b += d; }).on('end', () => { s.setHeader('Content-Type', 'application/json'); s.end(JSON.stringify({ method: q.method, url: q.url, headers: q.headers, body: b })); }); };

test('an app opens with a ticket that works once, and only for the web session that opened it', async () => {
  const a = await app(echo);
  assert.equal((await get(a.host)).status, 404, 'no cookie, no app');
  assert.equal(gateway.ticketUrl({ id: a.id, session: 'someone else', path: '/' }), null);
  const e = await enter(a, { path: '/admin?x=1#top' });
  assert.equal(e.to, '/admin?x=1#top');
  assert.match(e.set, /^__Host-wdp=.+; Path=\/; HttpOnly; SameSite=Lax; Secure$/);
  assert.equal((await get(a.host, e.url.pathname + e.url.search)).status, 403, 'the ticket is used up');
  assert.equal((await get(a.host, '/x', { headers: { cookie: e.cookie } })).status, 200);
  const b = await app(echo);
  assert.equal((await get(b.host, '/', { headers: { cookie: e.cookie } })).status, 404, 'a cookie opens one app only');
  const t = new URL(gateway.ticketUrl({ id: a.id, session: a.session, path: '/' }));
  assert.equal((await get(b.host, t.pathname + t.search)).status, 403, 'and so does a ticket');
  a.close();
  assert.equal((await get(a.host, '/x', { headers: { cookie: e.cookie } })).status, 404, 'closed with its tab');
});

test('tickets lead to the preview itself, never elsewhere', async () => {
  const a = await app(echo);
  for (const [asked, to] of [['//evil.example', '/'], ['https://evil.example/x', '/'], ['/\\evil.example', '/'], ['/a//b', '/a//b'], ['javascript:alert(1)', '/'], ['x/../y', '/y'], ['', '/']]) assert.equal((await enter(a, { path: asked })).to, to, asked);
});

test('the app sees a local visitor: no webdesk cookies, no proxy headers, its own origin', async () => {
  const a = await app(echo), { cookie } = await enter(a), origin = `https://${a.host}`;
  const r = JSON.parse((await get(a.host, '/api?q=%2Fa', { method: 'POST', body: 'hello', headers: { cookie: `sid=1; ${cookie}; CF_Authorization=jwt; __Host-wr=main; theme=dark`, origin, referer: origin + '/form', 'content-length': 5,
    'x-forwarded-for': '1.2.3.4', 'x-forwarded-host': a.host, 'cf-access-jwt-assertion': 'jwt', 'x-pomerium-jwt-assertion': 'jwt', authorization: 'Basic app', connection: 'keep-alive, x-hop', 'x-hop': '1', 'sec-fetch-site': 'same-origin' } })).body);
  const local = `http://localhost:${a.port}`;
  assert.deepEqual([r.method, r.url, r.body], ['POST', '/api?q=%2Fa', 'hello']);
  assert.deepEqual([r.headers.host, r.headers.origin, r.headers.referer, r.headers.cookie, r.headers.authorization], [`localhost:${a.port}`, local, local + '/form', 'sid=1; theme=dark', 'Basic app']);
  assert.deepEqual(Object.keys(r.headers).filter((k) => /^(x-|cf-)/.test(k)), []);
});

test('what comes back stays at the preview’s address', async () => {
  const a = await app((q, s) => {
    s.writeHead(302, { Location: `http://127.0.0.1:${a.port}/login?next=/`, 'Set-Cookie': ['sid=1; Domain=example.com; Path=/; SameSite=Strict', '__Host-wdp=stolen; Path=/', 'old=; Max-Age=0'],
      'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'", 'Clear-Site-Data': '"cookies"', 'Strict-Transport-Security': 'max-age=1; includeSubDomains', 'Access-Control-Allow-Origin': `http://localhost:${a.port}` });
    s.end();
  });
  const tab = await get(a.host, '/', { headers: { cookie: (await enter(a)).cookie } });
  assert.equal(tab.headers.location, `https://${a.host}/login?next=/`);
  assert.deepEqual(tab.headers['set-cookie'], ['sid=1; Path=/; SameSite=Strict', 'old=; Max-Age=0']);
  assert.deepEqual([tab.headers['clear-site-data'], tab.headers['strict-transport-security'], tab.headers['x-frame-options'], tab.headers['access-control-allow-origin']], [undefined, undefined, 'DENY', `https://${a.host}`]);
  const f = await enter(a, { frame: true });
  assert.match(f.set, /^__Host-wdpf=.+; SameSite=None; Secure; Partitioned$/);
  const frame = await get(a.host, '/', { headers: { cookie: f.cookie } });
  assert.deepEqual([frame.headers['x-frame-options'], frame.headers['content-security-policy']], [undefined, "default-src 'self'"]);
  assert.equal(frame.headers['set-cookie'][0], 'sid=1; Path=/; SameSite=None; Secure; Partitioned');
});

test('other sites and other previews can link to an app, and nothing else', async () => {
  const a = await app(echo), { cookie } = await enter(a);
  const as = (site, mode, method = 'GET') => get(a.host, '/', { method, headers: { cookie, 'sec-fetch-site': site, 'sec-fetch-mode': mode } }).then((r) => r.status);
  assert.deepEqual([await as('same-origin', 'cors', 'POST'), await as('none', 'navigate'), await as('same-site', 'navigate')], [200, 200, 200]);
  assert.deepEqual([await as('same-site', 'no-cors'), await as('same-site', 'cors'), await as('cross-site', 'navigate', 'POST')], [403, 403, 403]);
});

test('webdesk never answers under the wildcard, whatever headers a page adds', async () => {
  for (const [host, headers] of [['nobody.example.com', {}], ['p' + 'a'.repeat(25) + '.example.com', { 'x-forwarded-host': 'desk.example.com' }], ['127.0.0.1', { 'x-forwarded-host': 'desk.example.com, other.example.com' }], ['a.b.example.com', {}]]) {
    const r = await get(host, '/', { headers }); assert.equal(r.status, 404, host); assert.ok(!r.body.includes('webdesk itself'));
  }
  for (const [host, headers] of [['desk.example.com', {}], ['127.0.0.1', { 'x-forwarded-host': 'desk.example.com' }], ['example.com', {}], ['notexample.com', {}]]) assert.equal((await get(host, '/', { headers })).body, 'webdesk itself', host);
});

test('a shared computer: a new address each time, nothing cached or kept, and no separate tab', async () => {
  const a = await app((q, s) => { s.setHeader('Set-Cookie', ['sid=1; Max-Age=999; Path=/', 'gone=; Expires=Thu, 01 Jan 1970 00:00:00 GMT']); s.setHeader('Cache-Control', 'max-age=9999'); s.end('ok'); }, { opts: { shared: true } });
  const same = await app(echo, { opts: { shared: true, target: { https: false, host: 'localhost', port: a.port } } });
  assert.notEqual(a.id, same.id);
  assert.throws(() => gateway.ticketUrl({ id: a.id, session: a.session, path: '/' }), { status: 403 });
  const { cookie } = await enter(a, { frame: true }), r = await get(a.host, '/', { headers: { cookie } });
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.deepEqual(r.headers['set-cookie'], ['sid=1; Path=/; SameSite=None; Secure; Partitioned', 'gone=; Max-Age=0; SameSite=None; Secure; Partitioned']);
  assert.equal((await get(a.host, '/sw.js', { headers: { cookie, 'service-worker': 'script' } })).status, 403);
});

test('an app keeps its address, and each user has their own', () => {
  const id = (user, scope, p) => { const v = gateway.register({ user, session: crypto.randomUUID(), shared: false, scope, target: { https: false, host: 'localhost', port: p }, connect: async () => null }); v.close(); return v.id; };
  assert.equal(id('ann', 'c1', 3000), id('ann', 'c1', 3000));
  assert.equal(new Set([id('ann', 'c1', 3000), id('bob', 'c1', 3000), id('ann', 'c2', 3000), id('ann', 'c1', 3001)]).size, 4);
  assert.match(id('ann', 'c1', 3000), /^p[a-z2-7]{25}$/);
});

test('large bodies, streams and many requests pass, over few connections', async () => {
  const big = crypto.randomBytes(3 << 20), sum = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const a = await app((q, s) => {
    if (q.url === '/up') { const h = crypto.createHash('sha256'); q.on('data', (d) => h.update(d)).on('end', () => s.end(h.digest('hex'))); return; }
    if (q.url === '/events') { s.writeHead(200, { 'Content-Type': 'text/event-stream' }); s.write('data: 1\n\n'); return; }
    s.end('ok ' + q.url);
  });
  const { cookie } = await enter(a);
  assert.equal((await get(a.host, '/up', { method: 'POST', body: big, headers: { cookie } })).body, sum(big));
  const before = a.dials.n;
  for (let i = 0; i < 20; i++) assert.equal((await get(a.host, '/' + i, { headers: { cookie } })).body, 'ok /' + i);
  assert.ok(a.dials.n - before <= 1, `${a.dials.n - before} new connections for 20 requests`);
  const first = await new Promise((resolve, reject) => { const q = http.get({ port, host: '127.0.0.1', path: '/events', headers: { host: a.host, cookie } }, (r) => r.once('data', (d) => { q.destroy(); resolve(String(d)); })); q.on('error', reject); });
  assert.equal(first, 'data: 1\n\n', 'a stream arrives as it is sent');
});

test('WebSockets work, from the app’s own pages only, and end with the preview', async () => {
  const a = await app(echo), seen = [], wss = new WebSocketServer({ server: a.server });
  wss.on('connection', (ws, q) => { seen.push(q.headers); ws.on('message', (d) => ws.send('echo ' + d)); });
  const { cookie } = await enter(a);
  const dial = (headers) => new Promise((resolve) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/live`, { headers: { host: a.host, ...headers } }); ws.on('open', () => resolve(ws)).on('error', (e) => resolve(e.message)); });
  assert.match(await dial({ cookie }), /403/); assert.match(await dial({ cookie, origin: 'https://evil.example' }), /403/); assert.match(await dial({ origin: `https://${a.host}` }), /404/);
  const ws = await dial({ cookie, origin: `https://${a.host}` });
  ws.send('hi');
  assert.equal(String((await new Promise((r) => ws.once('message', r)))), 'echo hi');
  assert.deepEqual([seen[0].origin, seen[0].host, seen[0].cookie], [`http://localhost:${a.port}`, `localhost:${a.port}`, undefined]);
  const closed = new Promise((r) => ws.on('close', r)); a.close(); await closed;
});

test('an app that is down, slow to start, or closes idle connections', async () => {
  const a = await app(echo), { cookie } = await enter(a);
  a.server.keepAliveTimeout = 1;
  for (let i = 0; i < 5; i++) { assert.equal((await get(a.host, '/', { headers: { cookie } })).status, 200); await new Promise((r) => setTimeout(r, 40)); }
  const down = gateway.register({ user: 'ann', session: 'd', shared: false, scope: 'c', target: { https: false, host: 'localhost', port: 1 }, connect: async () => { throw new Error('Nothing answers <there>.'); } });
  const r = await get(down.id + '.example.com', '/', { headers: { cookie: (await enter({ ...down, session: 'd' })).cookie } });
  assert.equal(r.status, 502); assert.match(r.body, /Nothing answers &lt;there&gt;\./);
});

test('https apps with a certificate of their own', { skip: (() => { try { execFileSync('openssl', ['version']); return false; } catch { return 'no openssl'; } })() }, async () => {
  const d = process.env.WEBREMOTE_DATA_DIR;
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', d + '/k', '-out', d + '/c', '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
  const told = [], a = await app(echo, { tls: { key: fs.readFileSync(d + '/k'), cert: fs.readFileSync(d + '/c') }, opts: { onCert: (ok) => told.push(ok) } });
  const { cookie } = await enter(a), r = await get(a.host, '/s', { headers: { cookie, origin: `https://${a.host}` } });
  assert.equal(JSON.parse(r.body).headers.origin, `https://localhost:${a.port}`);
  assert.deepEqual(told, [false]);
});

test('addresses: a wildcard over https, or localhost', () => {
  assert.equal(address.text(address.parse(' https://*.Preview.Example.com/ ')), 'https://*.preview.example.com');
  assert.equal(address.text(address.parse('http://*.preview.localhost:8443')), 'http://*.preview.localhost:8443');
  assert.equal(address.parse(''), null);
  for (const bad of ['https://preview.example.com', 'http://*.example.com', 'https://a-*.example.com', '*.example.com', 'https://*.example.com/x', "https://*.example.com; script-src *", 'https://*.*.example.com']) assert.throws(() => address.parse(bad), { status: 400 }, bad);
});
