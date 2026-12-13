// Tests for the port of VallierDev/uu-remote-linux src/login.rs + src/viewer/api.rs (GPL-3.0)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from './api.js';
import { UUError } from './api.js';
import { signRequest } from './sign.js';

const JOIN_FIXTURE = { code: 0, msg: 'fixture only', data: { token: 'synthetic-room-ticket', signaling_list: ['ws://signaling.example.invalid'], ws_connect_timeout_ms: 1000, report_token: 'synthetic-report-ticket', report_url: 'https://reports.example.invalid', report_server_address: '', streamer_retry_delta_ms: 0, international_connect: false } };
const clone = (v) => JSON.parse(JSON.stringify(v));

test('qr poll keeps waiting, scanned and confirmed distinct (login.rs)', () => {
  const reply = (status) => ({ code: 0, data: { status } });
  assert.deepEqual(api.qrPollAction(1, 200, reply(1)), { action: 'wait', status: 1 });
  assert.deepEqual(api.qrPollAction(1, 200, reply(2)), { action: 'scanned' });
  assert.deepEqual(api.qrPollAction(2, 200, reply(2)), { action: 'wait', status: 2 });
  assert.deepEqual(api.qrPollAction(2, 200, reply(4)), { action: 'confirmed' });
  assert.deepEqual(api.qrPollAction(1, 200, reply(0)), { action: 'refresh', delayMs: 350 });
  assert.deepEqual(api.qrPollAction(2, 200, reply(3)), { action: 'refresh', delayMs: 0 });
  assert.deepEqual(api.qrPollAction(2, 400, { code: 1190 }), { action: 'failed', reason: 'QR code expired' });
  for (const last of [1, 2]) {
    for (const body of [null, { code: 1 }, { code: 0, data: { status: 4 } }]) {
      assert.deepEqual(api.qrPollAction(last, 503, body), { action: 'failed', reason: 'QR status check failed' });
    }
    for (const data of [null, {}, { status: '4' }, { status: 99 }, { status: -1 }]) {
      assert.deepEqual(api.qrPollAction(last, 200, { code: 0, data }), { action: 'failed', reason: 'Unexpected QR status response' });
    }
  }
});

test('qr errors never echo server content; ticket prefers status_query_ticket', () => {
  assert.throws(() => api.qrData('qrcode gen', 400, { code: 1001, msg: 'fixture-token', data: [{ loc: 'fixture-ticket' }] }),
    (e) => e.message === 'qrcode gen: http_status=400 api_code=1001');
  assert.equal(api.qrTicket({ token: 'old', status_query_ticket: 'new' }), 'new');
  assert.equal(api.qrTicket({ token: 'old' }), 'old');
  assert.equal(api.qrTicket({ status_query_ticket: '' }), null);
});

test('join parsing, defaults and error policy (api.rs)', () => {
  const d = api.parseJoin(200, clone(JOIN_FIXTURE));
  assert.equal(d.signaling_list.length, 1); assert.equal(d.publisher_platform, null);
  const mac = clone(JOIN_FIXTURE); mac.data.publisher_platform = 4;
  assert.equal(api.parseJoin(200, mac).publisher_platform, 4);
  for (const key of ['report_token', 'report_url']) {
    const v = clone(JOIN_FIXTURE); delete v.data[key];
    assert.throws(() => api.parseJoin(200, v), (e) => e.kind === 'invalid_response');
  }
  const minimal = api.parseJoin(200, { code: 0, msg: '', data: { report_token: '', report_url: '' } });
  assert.ok(!minimal.token && minimal.signaling_list.length === 0 && !minimal.international_connect);
  assert.throws(() => api.parseJoin(503, clone(JOIN_FIXTURE)), (e) => e.kind === 'api' && e.code === 503);
  assert.throws(() => api.parseJoin(422, { code: 1120, msg: '', data: null }), (e) => e.kind === 'auth_expired');
  assert.throws(() => api.parseJoin(200, { code: 0, msg: '' }), (e) => e.kind === 'missing_room');
  for (const [key, bad] of [['token', false], ['signaling_list', [7]], ['ws_connect_timeout_ms', 2147483648], ['international_connect', 1], ['report_url', 7]]) {
    const v = clone(JOIN_FIXTURE); v.data[key] = bad;
    assert.throws(() => api.parseJoin(200, v), (e) => e.kind === 'invalid_response', key);
  }
  for (const code of [-1, 2002, 2006, 2007, 4042]) assert.equal(api.retryDelay(Object.assign(new UUError('api', '', code)), 0, true), null);
  for (let r = 0; r < 5; r++) assert.equal(api.retryDelay(new UUError('api', '', 5000), r, true), 3000);
  assert.equal(api.retryDelay(new UUError('api', '', 5000), 5, true), null);
  assert.equal(api.retryDelay(new UUError('api', '', 5000), 0, false), null);
  assert.equal(api.retryDelay(new UUError('transport', ''), 0, true), null);
});

test('user messages for 2002 / 900005 / expiry', () => {
  assert.match(api.userMessage(new UUError('api', '', 2002)), /already being controlled.*2002/);
  assert.match(api.userMessage(new UUError('api', '', 900005)), /one at a time.*900005/);
  assert.match(api.userMessage(new UUError('auth_expired', '')), /sign in again/);
});

test('device id is one opaque path segment', () => {
  assert.equal(api.pathSegment('a/b?c'), 'a%2Fb%3Fc');
  for (const bad of ['', '.', '..']) assert.throws(() => api.pathSegment(bad), (e) => e.kind === 'invalid_device');
});

test('device mapping: alias, CONNECTED, platform, own device excluded (ui.rs device_rows)', () => {
  const data = {
    current_device: { device_id: 'self' },
    my_binded_devices: [
      { device_id: 'd1', alias: 'a\tb', platform: 4, status: 'CONNECTED' },
      { device_id: 'd2', alias: 'local host', platform: 1, status: 'DISCONNECTED' },
      { device_id: 'self', alias: 'gateway' }, { alias: 'no id' },
    ],
    others_shared_devices: [{ device_id: 's1', platform: 8 }],
  };
  assert.deepEqual(api.mapDevices(data, 'self'), [
    { id: 'd1', name: 'a b', online: true, platform: 'mac', meta: { platformCode: 4, shared: false } },
    { id: 'd2', name: 'local host', online: false, platform: 'windows', meta: { platformCode: 1, shared: false } },
    { id: 's1', name: 's1', online: false, platform: 'linux', meta: { platformCode: 8, shared: true } },
  ]);
  assert.equal(api.devicePlatform(data, 's1'), 8);
  assert.equal(api.devicePlatform(data, 'missing'), null);
  assert.equal(api.keyboardForPlatform(1), 'windows'); assert.equal(api.keyboardForPlatform(8), 'windows');
  assert.equal(api.keyboardForPlatform(4), 'mac');
  for (const p of [0, -1, 2, 3, 5, 999, null]) assert.equal(api.keyboardForPlatform(p), null);
});

function mockFetch(replies) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, ...init });
    const [status, body] = replies.shift();
    return { status, json: async () => (typeof body === 'string' ? JSON.parse(body) : body) };
  };
  fn.calls = calls;
  return fn;
}

test('signed join and device list over a mocked transport', async () => {
  const creds = { token: 'synthetic-auth', csrf: 'c', sign_key: 'synthetic-key', base_url: 'http://127.0.0.1:1' };
  const fetchImpl = mockFetch([[200, { code: 0, data: { my_binded_devices: [] } }], [200, clone(JOIN_FIXTURE)]]);
  const { status } = await api.request(creds, 'GET', '/api/v1/device/list', undefined, { fetchImpl });
  assert.equal(status, 200);
  await api.join(creds, 'synthetic-device', { fetchImpl });
  const [list, join] = fetchImpl.calls;
  assert.equal(list.method, 'GET'); assert.equal(list.url, 'http://127.0.0.1:1/api/v1/device/list'); assert.equal(list.body, undefined);
  assert.equal(join.url, 'http://127.0.0.1:1/api/v1/room/join/by_device/synthetic-device');
  assert.equal(join.body, '{"force_join":false}');
  const params = Object.fromEntries(Object.entries(join.headers).filter(([k]) => k.startsWith('x-param-')));
  assert.equal(join.headers['X-Param-SIGN'], signRequest('synthetic-key', 'POST', '/api/v1/room/join/by_device/synthetic-device', params, '{"force_join":false}'));
});

test('join retries five times then stops; terminal codes stop at once', async () => {
  const creds = { token: 't', sign_key: 'k', base_url: 'http://127.0.0.1:1' };
  const sleeps = [];
  const fetchImpl = mockFetch(Array.from({ length: 6 }, () => [503, { code: 5000, msg: 'fixture' }]));
  await assert.rejects(api.join(creds, 'dev', { fetchImpl, sleep: async (ms) => sleeps.push(ms) }), (e) => e.code === 5000);
  assert.equal(fetchImpl.calls.length, 6); assert.deepEqual(sleeps, [3000, 3000, 3000, 3000, 3000]);
  for (const code of [-1, 1120, 2002, 2006, 2007, 4042]) {
    const f = mockFetch([[422, { code, msg: 'fixture' }]]);
    await assert.rejects(api.join(creds, 'dev', { fetchImpl: f, sleep: async () => {} }), (e) => (code === 1120 ? e.kind === 'auth_expired' : e.code === code));
    assert.equal(f.calls.length, 1);
  }
});

test('device list maps 1120 to an expired login', async () => {
  const f = mockFetch([[422, { code: 1120 }]]);
  await assert.rejects(api.deviceList({ token: 't', base_url: 'http://127.0.0.1:1' }, { fetchImpl: f }), (e) => e.kind === 'auth_expired');
});

test('QR login exchange extracts token, user and csrf; prepareDevice registers once', async () => {
  const payload = Buffer.from('{"csrf":"c-1"}').toString('base64url');
  const f = mockFetch([[200, { code: 0, data: { token: `h.${payload}.s`, user_id: 'u1', nickname: 'Nick' } }]]);
  const r = await api.qrLogin({ base_url: 'http://127.0.0.1:1' }, 'ticket', 'https://qr', { fetchImpl: f });
  assert.deepEqual(r, { token: `h.${payload}.s`, csrf: 'c-1', user_id: 'u1', account_name: 'Nick' });
  assert.equal(f.calls[0].body, '{"token":"ticket","qrcode_jump_url":"https://qr"}');
  const g = mockFetch([[200, { code: 0, data: { device_id: 'dev-new' } }]]);
  const { identity, created } = await api.prepareDevice({ base_url: 'http://127.0.0.1:1' }, { fetchImpl: g });
  assert.ok(created); assert.equal(identity.device_id, 'dev-new');
  assert.equal(identity.system_id, identity.system_id.toUpperCase());
  assert.ok(g.calls[0].url.endsWith('/api/v1/device/windows/init'));
  const again = await api.prepareDevice(identity, { fetchImpl: mockFetch([]) });
  assert.equal(again.created, false);
});
