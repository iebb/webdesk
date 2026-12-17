import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import * as relay from './relay.js';

test('relay: off without config; short-lived HMAC credentials with it', () => {
  delete process.env.WEBDESK_TURN_URLS; delete process.env.WEBDESK_TURN_SECRET;
  assert.equal(relay.iceServers('ann'), null);
  process.env.WEBDESK_TURN_SECRET = 'a-long-enough-secret';
  process.env.WEBDESK_TURN_URLS = 'http://bad, javascript:x';
  assert.equal(relay.configured(), false);
  process.env.WEBDESK_TURN_URLS = 'turn:192.0.2.1:3478?transport=udp, turn:192.0.2.1:3478?transport=tcp';
  const [s] = relay.iceServers('ann', 1_000_000);
  assert.equal(s.urls.length, 2);
  assert.match(s.username, /^87400:[0-9a-f]{12}$/);
  assert.equal(s.credential, crypto.createHmac('sha1', 'a-long-enough-secret').update(s.username).digest('base64'));
  assert.ok(!JSON.stringify(s).includes('ann') && !JSON.stringify(s).includes('long-enough'));
});

test('relay installer: blocks private ranges, and no IPv6 range (coturn would apply it to IPv4 peers)', () => {
  const rules = [...fs.readFileSync(new URL('../../deploy/relay/install.sh', import.meta.url), 'utf8').matchAll(/^denied-peer-ip=(.+)$/gm)].map((m) => m[1]);
  for (const start of ['10.0.0.0', '127.0.0.0', '169.254.0.0', '172.16.0.0', '192.168.0.0']) assert.ok(rules.some((r) => r.startsWith(start + '-')), start);
  assert.deepEqual(rules.filter((r) => r.includes(':')), []);
});
