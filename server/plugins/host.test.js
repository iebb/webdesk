import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-plug-'));
process.env.WEBREMOTE_DATA_DIR = data;
const ext = path.join(data, 'plugins', 'hello');
fs.mkdirSync(path.join(ext, 'public'), { recursive: true });
fs.writeFileSync(path.join(ext, 'plugin.json'), JSON.stringify({ id: 'hello', name: 'Hello', version: '0.1.0', server: 'server.js', csp: { 'connect-src': ['data:', 'https://ok.example.com', "'unsafe-eval'"] } }));
fs.writeFileSync(path.join(ext, 'public', 'view.js'), 'export async function mount() { return { dispose() {} }; }');
fs.writeFileSync(path.join(data, 'secret.txt'), 'nope');
fs.writeFileSync(path.join(ext, 'package.json'), '{"type":"module"}'); // external plugins: ESM via package.json or .mjs
const mjs = path.join(data, 'plugins', 'hook-only');
fs.mkdirSync(mjs, { recursive: true });
fs.writeFileSync(path.join(mjs, 'plugin.json'), JSON.stringify({ id: 'hook-only', server: 'audit.mjs' }));
fs.writeFileSync(path.join(mjs, 'audit.mjs'), "export default function (w) { w.on('auth.login', () => {}); }");
fs.writeFileSync(path.join(ext, 'server.js'), `
export const seen = [];
export default function setup(w) {
  w.protocol({ kind: 'hello', label: 'Hello', fields: [], actions: { desktop: 'view.js', files: { viewer: 'view.js', label: 'Browse' } }, listDevices: async () => [{ id: 'a', name: 'A' }] });
  w.route('GET', '/ping', async (ctx, q) => ({ pong: q.x, user: ctx.user }));
  w.on('session.open', (e) => seen.push(e)); w.on('session.close', () => seen.push('always'), { always: true });
  w.every(5, () => { seen.ticks = (seen.ticks || 0) + 1; }); w.onTurnOff(() => seen.push('off')); w.provide('greeter', { hi: () => 'hi' });
  w.settings([{ key: 'greeting', label: 'Greeting', type: 'text' }, { key: 'token', label: 'Token', type: 'password', secret: true }]);
}`);
const bad = path.join(data, 'plugins', 'broken');
fs.mkdirSync(bad, { recursive: true });
fs.writeFileSync(path.join(bad, 'plugin.json'), JSON.stringify({ id: 'broken', server: 'nope.js' }));

const plugins = await import('./host.js');
const hooks = await import('../core/hooks.js');
await plugins.loadAll();

test('built-in and external plugins load; a broken one is isolated', () => {
  const kinds = plugins.publicKinds().map((k) => k.kind);
  for (const k of ['rdp', 'vnc', 'ssh', 'rustdesk', 'uu', 'hello']) assert.ok(kinds.includes(k), k);
  const list = plugins.adminList();
  assert.match(list.find((p) => p.id === 'broken').error, /nope\.js|Cannot find/);
  assert.equal(list.find((p) => p.id === 'hello').builtin, false);
  assert.equal(list.find((p) => p.id === 'hook-only').error, null);
});

test('actions resolve to plugin URLs with default labels', () => {
  const a = plugins.protocol('hello');
  assert.equal(a.defaultAction, 'desktop');
  assert.equal(a.resolvedActions.desktop.viewer, '/plugins/hello/view.js');
  assert.equal(a.resolvedActions.files.label, 'Browse');
  assert.deepEqual(plugins.protocol('ssh').resolvedActions.files.viewer, '/plugins/ssh/files.js');
});

test('static files stay inside the plugin', () => {
  assert.ok(plugins.staticFile('hello', 'view.js'));
  assert.equal(plugins.staticFile('hello', '../../secret.txt'), null);
  assert.equal(plugins.staticFile('hello', '../plugin.json'), null);
  assert.equal(plugins.staticFile('nope', 'view.js'), null);
});

test('routes, hooks and settings work; disabling hides the protocol', async () => {
  const r = plugins.findRoute('hello', 'GET', '/ping');
  assert.deepEqual(await r.handler({ user: 'u' }, { x: '1' }), { pong: '1', user: 'u' });
  const mod = await import(path.join(ext, 'server.js'));
  hooks.emit('session.open', { user: 'u', action: 'desktop' });
  await new Promise((res) => setTimeout(res, 10));
  assert.equal(mod.seen.length, 1);
  plugins.saveSettings('hello', { greeting: 'hi', token: 's3cret' });
  const view = plugins.adminList().find((p) => p.id === 'hello');
  assert.deepEqual(view.values, { greeting: 'hi' });
  assert.deepEqual(view.secretsSet, ['token']);
  assert.ok(!fs.readFileSync(path.join(data, 'settings.json'), 'utf8').includes('s3cret'));
  plugins.setEnabled('hello', false);
  assert.equal(plugins.protocol('hello'), undefined);
  assert.equal(plugins.findRoute('hello', 'GET', '/ping'), null);
  assert.equal(plugins.staticFile('hello', 'view.js'), null);
  // Turned off means off: no events (except those it needs to clean up), no regular work, no services.
  const wait = () => new Promise((res) => setTimeout(res, 40)); await wait(); const ticks = mod.seen.ticks; assert.ok(ticks > 0); mod.seen.length = 0;
  hooks.emit('session.open', { user: 'u' }); hooks.emit('session.close', { user: 'u' }); plugins.setEnabled('hello', false); await wait();
  assert.deepEqual([[...mod.seen], mod.seen.ticks], [['always'], ticks], 'told once, not again when it was off already');
  assert.throws(() => plugins.service('greeter'), { status: 503, message: 'The “Hello” plugin is turned off.' });
  plugins.setEnabled('hello', true); await wait(); assert.ok(mod.seen.ticks > ticks); assert.equal(plugins.service('greeter').hi(), 'hi');
  assert.ok(plugins.protocol('hello'));
});
