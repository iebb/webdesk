// Runs deploy/updater/update.sh for real, with a local git repository and stand-ins for docker, curl and sleep.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../deploy/updater/update.sh', import.meta.url));
const run = (status, conclusion) => ({ total_count: 1, check_runs: [{ name: 'test', status, conclusion, app: { permissions: { statuses: 'write' } } }] });

function update(replies, conf = 'CI_API=https://ci.test/repo') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-updater-')), src = path.join(dir, 'src'), bin = path.join(dir, 'bin');
  for (const d of [src, bin, path.join(dir, 'updates/inbox')]) fs.mkdirSync(d, { recursive: true });
  const git = (...a) => execFileSync('git', ['-C', src, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(src, 'a'), '1'); git('add', '.'); git('commit', '-qm', 'one');
  replies.forEach((r, i) => fs.writeFileSync(path.join(dir, `reply${i + 1}`), JSON.stringify(r, null, 2)));
  const tool = (name, body) => fs.writeFileSync(path.join(bin, name), '#!/bin/sh\n' + body, { mode: 0o755 });
  tool('docker', `echo "$*" >> "${dir}/docker.log"; case "$*" in *Health*) echo healthy;; esac\n`);
  tool('sleep', 'exit 0\n');
  tool('curl', `echo "$*" >> "${dir}/curl.log"; n=$(wc -l < "${dir}/curl.log" | tr -d ' '); [ -f "${dir}/reply$n" ] || n=${replies.length}; cat "${dir}/reply$n"\n`);
  fs.writeFileSync(path.join(dir, 'updater.conf'), `REPO_URL="${src}"\nBRANCH=main\n${conf}\n`);
  fs.writeFileSync(path.join(dir, 'updates/inbox/request.json'), '{"ref":"latest"}');
  const r = spawnSync('sh', [script, 'apply'], { encoding: 'utf8', env: { ...process.env, WEBDESK_DIR: dir, PATH: bin + ':' + process.env.PATH } });
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } };
  const out = { code: r.status, status: JSON.parse(read('updates/outbox/status.json')), built: /^build /m.test(read('docker.log')), asked: read('curl.log'), sha: git('rev-parse', 'HEAD') };
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

test('updater: installs a commit once its tests pass, waiting while they run', () => {
  const r = update([{ total_count: 0, check_runs: [] }, run('in_progress', null), run('completed', 'success')]);
  assert.deepEqual([r.code, r.status.state, r.built], [0, 'done', true]);
  assert.equal(r.asked.trim().split('\n').length, 3);
  assert.ok(r.asked.includes(`/commits/${r.sha}/check-runs?check_name=test`));
});
test('updater: never builds a commit whose tests failed, are missing, or cannot be read', () => {
  const failed = update([run('completed', 'failure')]);
  assert.deepEqual([failed.code, failed.status.state, failed.built], [1, 'error', false]);
  assert.match(failed.status.message, /Tests failed/);
  for (const reply of [{ total_count: 0, check_runs: [] }, { message: 'Not Found' }]) {
    const r = update([reply]);
    assert.deepEqual([r.code, r.status.state, r.built], [1, 'error', false]);
    assert.match(r.status.message, /No passing tests/);
  }
  assert.equal(update([run('completed', 'success')], '').built, false, 'a repository it cannot check');
});
test('updater: CI_CHECK= turns the check off', () => {
  const r = update([], 'CI_CHECK=');
  assert.deepEqual([r.status.state, r.built, r.asked], ['done', true, '']);
});
