import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-updates-'));
fs.mkdirSync(path.join(dir, 'inbox')); fs.mkdirSync(path.join(dir, 'outbox'));
process.env.WEBDESK_UPDATES_DIR = dir; process.env.WEBDESK_REVISION = 'abc1234';
const updates = await import('./updates.js');

test('updates: status from the outbox, requests into the inbox', () => {
  fs.writeFileSync(path.join(dir, 'outbox', 'available.json'), JSON.stringify({ latest: 'def5678aaaa', current: 'abc1234bbbb', checked: '2026-12-14T00:00:00Z', changes: [{ id: 'def5678', subject: 'Fix <b>things</b>' }] }));
  const s = updates.status();
  assert.equal(s.enabled, true); assert.equal(s.current, 'abc1234'); assert.equal(s.latest, 'def5678'); assert.equal(s.upToDate, false); assert.equal(s.changes.length, 1);
  for (const bad of ['main; rm -rf /', '../x', 'HEAD~1', '', 'v1.0', 'A'.repeat(41)]) assert.throws(() => updates.request(bad, 'admin'), /Invalid version/);
  updates.request('latest', 'admin');
  const req = JSON.parse(fs.readFileSync(path.join(dir, 'inbox', 'request.json'), 'utf8'));
  assert.equal(req.ref, 'latest'); assert.equal(req.by, 'admin');
  assert.equal(updates.status().state, 'queued');
});
