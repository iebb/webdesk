// Regression tests for the security audit (December 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.WEBREMOTE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-sec-'));
const { parseSessions } = await import('../services/importers.js');
const { isPrivateIp } = await import('../assistant/baseurl.js');
const { Users } = await import('../core/store.js');

test('importer stays fast on hostile input (no ReDoS)', () => {
  for (const text of ['a' + ' '.repeat(2 << 20) + 'b', 'host'.repeat(500_000) + '\nx', ('Host a\n  HostName ' + ' '.repeat(5000) + 'x\n').repeat(200)]) {
    const t0 = Date.now(); parseSessions(text, 'x'); assert.ok(Date.now() - t0 < 1500, `took ${Date.now() - t0} ms`);
  }
  assert.equal(parseSessions('Host web # prod\n  HostName 10.0.0.2\n  User me\n').items[0].values.host, '10.0.0.2');
});

test('private and loopback addresses are recognised', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.1.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) assert.ok(isPrivateIp(ip), ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111', '172.32.0.1']) assert.ok(!isPrivateIp(ip), ip);
});

test('user lookups ignore prototype keys; admin checks fail closed', () => {
  assert.equal(Users.get('__proto__'), undefined);
  assert.equal(Users.get('constructor'), undefined);
  assert.equal(Users.isAdmin(undefined), false);
  assert.equal(Users.isAdmin({ role: 'user' }), false);
  assert.equal(Users.isAdmin({ role: 'admin' }), true);
});


test('a page on a sibling address (a preview) gets nothing from the API, even with the cookie', async () => {
  const { api } = await import('../api/index.js'), { call } = await import('./call.js');
  Users.set('ann', { role: 'admin' });
  const ask = (site) => call((req, res, url) => api(req, res, url, { user: 'ann', csrf: 'x', ref: {} }), { method: 'GET', path: '/api/about', headers: { 'sec-fetch-site': site } }).then((r) => r.code);
  assert.deepEqual([await ask('same-site'), await ask('same-origin'), await ask('none')], [403, 200, 200]);
});
