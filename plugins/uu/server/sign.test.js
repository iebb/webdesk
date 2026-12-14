// Tests for the port of VallierDev/uu-remote-linux src/auth.rs / src/login.rs signing helpers (GPL-3.0)
import test from 'node:test';
import assert from 'node:assert/strict';
import { signRequest, buildHeaders, csrfFromToken, tokenLifetime, randomUuid, redact, redactUrls, userAgent, DEFAULT_SIGN_KEY, DEFAULT_CLIENT_VERSION } from './sign.js';

test('signature matches an independently computed HMAC-SHA256 vector', () => {
  // Vector computed with Python's hmac over the same string-to-sign (sorted x-param-*, METHOD+path+params+body).
  const headers = {
    'X-Param-Plat': '1', 'x-param-vn': '4.50.0.6652', 'x-param-vc': '6652', 'x-param-pkgn': 'com.netease.gameviewer',
    'x-param-chn': 'gwqd', 'x-param-lang': 'zh-CN', 'x-param-cnt': 'CN', 'x-param-client-id': 'fixture-client',
    'x-param-device-id': 'fixture-device', 'x-param-ts': '1700000000', 'x-param-sign': 'ignored', Authorization: 'ignored',
  };
  assert.equal(signRequest(DEFAULT_SIGN_KEY, 'post', '/api/v1/room/join/by_device/dev1', headers, '{"force_join":false}'),
    '0ba91f65c93ee8202407a94ab70b9de12ba18894cc83c7d60f386bebb6d95f24');
  assert.equal(signRequest('fixture-key', 'GET', '/api/v1/device/list', { 'x-param-a': '1' }, ''),
    'd22e49695499bcf3f48f3fd1369ab649e39308b5bb251a76e97901213e71ad6e');
});

test('build_headers signs exactly the x-param headers it sends (auth.rs guest/version tests, account form)', () => {
  const creds = { user_id: 'fixture-account', token: 'fixture-token', csrf: 'fixture-csrf', client_id: 'fixture-client', device_id: 'fixture-device', sign_key: 'fixture-sign-key' };
  const h = buildHeaders(creds, 'POST', '/api/v1/room/create', '{}', 1700000000);
  assert.equal(h.Authorization, 'Bearer fixture-token');
  assert.equal(h.Cookie, 'nrd_access_token=fixture-token; nrd_csrf_access_token=fixture-csrf');
  assert.equal(h['X-CSRF-TOKEN'], 'fixture-csrf');
  assert.equal(h['x-param-user-id'], 'fixture-account');
  assert.ok(!('x-param-system-id' in h), 'absent identifiers are not sent');
  const params = Object.fromEntries(Object.entries(h).filter(([k]) => k.startsWith('x-param-')));
  assert.equal(h['X-Param-SIGN'], signRequest('fixture-sign-key', 'POST', '/api/v1/room/create', params, '{}'));
  const { 'x-param-user-id': _, ...without } = params;
  assert.notEqual(h['X-Param-SIGN'], signRequest('fixture-sign-key', 'POST', '/api/v1/room/create', without, '{}'));
  // Empty vs {} body sign differently (requestPlain).
  assert.notEqual(buildHeaders(creds, 'POST', '/p', '', 1)['X-Param-SIGN'], buildHeaders(creds, 'POST', '/p', '{}', 1)['X-Param-SIGN']);
});

test('version headers report the binary default', () => {
  const h = buildHeaders({}, 'GET', '/api/v1/test', '', 1);
  assert.equal(h['x-param-vn'], DEFAULT_CLIENT_VERSION);
  assert.equal(h['x-param-vc'], DEFAULT_CLIENT_VERSION.split('.').pop());
  assert.equal(h['User-Agent'], 'UURemote/4.50.0 (Windows NT 10.0; Win64; x64)');
  assert.equal(userAgent('1.2.3.4'), 'UURemote/1.2.3 (Windows NT 10.0; Win64; x64)');
  assert.ok(!('Authorization' in h) && !('Cookie' in h));
});

test('csrf claim and token lifetime come from the JWT payload only', () => {
  const payload = Buffer.from('{"sub":"u","csrf":"c-1"}').toString('base64url');
  assert.equal(csrfFromToken(`h.${payload}.s`), 'c-1');
  assert.equal(csrfFromToken('bad'), null);
  const exp = Buffer.from('{"exp":2200,"ignored":"test-only"}').toString('base64url');
  assert.equal(tokenLifetime(`h.${exp}.s`, 1000), 1200);
  assert.equal(tokenLifetime('opaque', 1000), null);
  assert.equal(tokenLifetime('h.invalid.s', 1000), null);
});

test('uuid shape and redaction', () => {
  const u = randomUuid();
  assert.equal(u.length, 36); assert.equal(u[14], '4');
  assert.equal(redact('abcdefghijkl'), 'abc…(12)');
  assert.equal(redact('abc'), '***');
  assert.equal(redactUrls('proxy http://user:secret@proxy.example:3128 failed for (https://api.example/p?token=abc)'),
    'proxy http://proxy.example:3128 failed for (https://api.example/p)');
});
