// Tailscale plugin against a local stand-in for api.tailscale.com.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';

const seen = [];
let authorizedBody = null;
const DEVICES = [
  { id: '111', nodeId: 'nA', name: 'build.tail1234.ts.net', hostname: 'build', addresses: ['127.0.0.1', 'fd7a:115c::1'], os: 'linux', user: 'ann@example.com', tags: ['tag:server'], connectedToControl: true, authorized: true, expires: '2027-01-01T00:00:00Z', advertisedRoutes: ['10.0.0.0/24'], enabledRoutes: [] },
  { id: '222', nodeId: 'nB', name: 'laptop.tail1234.ts.net', hostname: 'Ann’s MacBook', addresses: ['100.64.0.9'], os: 'macOS', lastSeen: '2020-01-01T00:00:00Z', authorized: false, keyExpiryDisabled: true },
];
const api = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; });
  req.on('end', () => {
    seen.push(`${req.method} ${req.url} ${req.headers.authorization || ''}`);
    const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/api/v2/oauth/token') return new URLSearchParams(body).get('client_secret') === 'oc-secret' ? send(200, { access_token: 'oauth-tok', expires_in: 3600 }) : send(401, {});
    if (!['Bearer good', 'Bearer oauth-tok'].includes(req.headers.authorization)) return send(401, { message: 'unauthorized' });
    if (req.url.startsWith('/api/v2/tailnet/-/devices')) return send(200, { devices: DEVICES });
    if (req.url === '/api/v2/tailnet/-/acl') return send(200, { acls: [{ action: 'accept', src: ['*'], dst: ['*:*'] }] });
    if (req.url === '/api/v2/device/222/authorized' && req.method === 'POST') { authorizedBody = JSON.parse(body); return send(200, {}); }
    send(404, { message: 'not found' });
  });
});
await new Promise((r) => api.listen(0, '127.0.0.1', r));
api.unref(); // lets the test process exit when the tests are done
process.env.WEBDESK_TAILSCALE_API = `http://127.0.0.1:${api.address().port}`;
const { default: setup, find, shape } = await import('./server.js');

let adapter;
setup({ protocol: (a) => { adapter = a; } });
const ctx = (secrets, access = 'owner', config = { tailnet: '-' }) => ({ upstream: { id: 'u' + Math.random(), kind: 'tailscale', name: 'Home', config }, secrets, access, owner: 'ann', session: { user: 'ann', csrf: 'c', publicMode: false } });
const tool = (n) => adapter.tools.find((t) => t.name === n);

test('tailscale: devices as resources, details, lookups', async () => {
  const c = ctx({ apiKey: 'good' });
  const list = await adapter.listDevices(c);
  assert.deepEqual(list.map((d) => [d.id, d.name, d.platform, d.online]), [['111', 'build', 'linux', true], ['222', 'laptop', 'macOS', false]]);
  const d = await adapter.action(c, 'device', { id: '222' });
  assert.equal(d.authorized, false); assert.equal(d.keyExpiry, null); assert.equal(d.ip, '100.64.0.9');
  assert.equal(find(list.map((x) => ({ ...shape(DEVICES.find((y) => y.id === x.id)) })), 'build.tail1234.ts.net').id, '111');
  assert.throws(() => find([], 'nope'), /No device/);
});

test('tailscale: validate checks credentials; OAuth clients work', async () => {
  await assert.rejects(adapter.validate({ config: { tailnet: '-' }, secrets: {} }), /API access token/);
  await assert.rejects(adapter.validate({ config: { tailnet: '-' }, secrets: { apiKey: 'bad' } }), /refused/);
  await adapter.validate({ config: { tailnet: '-' }, secrets: { apiKey: 'good' } });
  const o = ctx({ oauthClientSecret: 'oc-secret' }, 'owner', { tailnet: '-', oauthClientId: 'oc' });
  assert.equal((await adapter.listDevices(o)).length, 2);
  assert.ok(seen.some((l) => l.includes('Bearer oauth-tok')));
});

test('tailscale: agent tools (read, reachability, approval needs owner/manage)', async () => {
  const c = ctx({ apiKey: 'good' }), call = {};
  assert.deepEqual((await tool('tailscale_devices').handler(c, { online_only: true }, call)).map((d) => d.name), ['build']);
  assert.deepEqual((await tool('tailscale_devices').handler(c, { search: 'tag:server' }, call)).map((d) => d.name), ['build']);
  assert.equal((await tool('tailscale_device').handler(c, { device: '100.64.0.9' }, call)).name, 'laptop');
  assert.equal((await tool('tailscale_policy').handler(c, {}, call)).acls.length, 1);
  const srv = net.createServer().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const port = srv.address().port;
  const r = await tool('tailscale_reachable').handler(c, { device: 'build', port }, call);
  assert.equal(r.reachable[port], true); srv.close();
  await assert.rejects(tool('tailscale_authorize_device').handler(ctx({ apiKey: 'good' }, 'use'), { device: 'laptop', authorized: true }, call), /owner or a manager/);
  assert.match(await tool('tailscale_authorize_device').handler(c, { device: 'laptop', authorized: true }, call), /approved/);
  assert.deepEqual(authorizedBody, { authorized: true });
});

