import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sq, checkPath, checkRef, checkRepoPaths, checkCloneUrl, repoName, parseStatus, parseLog, parseBranches,
  isBinary, decodeUtf8, gitError, gitCommand,
} from './git-format.js';

test('sq quotes for a POSIX shell', () => {
  assert.equal(sq('a b'), `'a b'`);
  assert.equal(sq(`it's`), `'it'\\''s'`);
  assert.equal(sq('$(rm -rf /)'), `'$(rm -rf /)'`);
});

test('checkPath accepts absolute paths and normalizes', () => {
  assert.equal(checkPath('/home/demo/'), '/home/demo');
  assert.equal(checkPath('/home//demo/./x/../y'), '/home/demo/y');
  assert.equal(checkPath('/'), '/');
  for (const bad of ['rel/path', '', null, 42, '/a\0b', '/a\nb', '/' + 'x'.repeat(5000)]) assert.throws(() => checkPath(bad));
});

test('checkRef', () => {
  for (const ok of ['main', 'feature/x-1', 'release_2.0', 'origin/main', 'v1.2.3']) assert.equal(checkRef(ok), ok);
  for (const bad of ['-f', '--upload-pack=x', 'a b', 'a..b', 'a;rm', '$(x)', 'x/', '/x', 'x.lock', '.hidden', 'a//b', 'a/.b', '', 'x.', 'a~1', 'a^', 'a:b', null])
    assert.throws(() => checkRef(bad), `${bad} should be rejected`);
});

test('checkRepoPaths', () => {
  assert.deepEqual(checkRepoPaths('/r', ['a.txt', 'dir/b c.js', '/r/x/y', '/r', '.']), ['a.txt', 'dir/b c.js', 'x/y', '.', '.']);
  assert.deepEqual(checkRepoPaths('/r', ['-rf']), ['-rf']); // safe: always passed after `--` with literal pathspecs
  for (const bad of [[], 'a', ['../x'], ['a/../../x'], ['/other/x'], ['/rx/y'], [''], ['a\0b'], [5]]) assert.throws(() => checkRepoPaths('/r', bad));
});

test('checkCloneUrl', () => {
  for (const ok of ['https://github.com/a/b.git', 'https://host:8443/x/y', 'ssh://git@host:22/a/b.git', 'ssh://host/a', 'git@github.com:a/b.git'])
    assert.equal(checkCloneUrl(ok), ok);
  for (const bad of ['http://x/y', 'file:///etc', 'ext::sh -c id', '-uhttps://x/y', 'https://x/y z', "https://x/y'", 'git@host:a;b', '/local/path', 'git://x/y', 'https://', null])
    assert.throws(() => checkCloneUrl(bad), `${bad} should be rejected`);
  assert.equal(repoName('https://github.com/a/webdesk.git'), 'webdesk');
  assert.equal(repoName('git@github.com:a/b'), 'b');
});

test('parseStatus: porcelain v2 -b -z', () => {
  const recs = [
    '# branch.oid 1234567890abcdef', '# branch.head main', '# branch.upstream origin/main', '# branch.ab +2 -1',
    '1 .M N... 100644 100644 100644 aaa bbb src/app.js',
    '1 A. N... 000000 100644 100644 000 ccc new file.txt',
    '2 R. N... 100644 100644 100644 ddd ddd R100 renamed name.md', 'old name.md',
    'u UU N... 100644 100644 100644 100644 e1 e2 e3 conflict.c',
    '? untracked dir/',
    '! ignored.log',
  ];
  const s = parseStatus(recs.join('\0') + '\0');
  assert.equal(s.branch, 'main'); assert.equal(s.upstream, 'origin/main');
  assert.equal(s.ahead, 2); assert.equal(s.behind, 1); assert.equal(s.detached, false);
  assert.deepEqual(s.files, [
    { path: 'src/app.js', x: '.', y: 'M', kind: 'changed' },
    { path: 'new file.txt', x: 'A', y: '.', kind: 'changed' },
    { path: 'renamed name.md', orig: 'old name.md', x: 'R', y: '.', kind: 'renamed' },
    { path: 'conflict.c', x: 'U', y: 'U', kind: 'unmerged' },
    { path: 'untracked dir/', x: '.', y: '?', kind: 'untracked' },
  ]);
  const init = parseStatus('# branch.oid (initial)\0# branch.head master\0');
  assert.equal(init.oid, null); assert.equal(init.branch, 'master'); assert.equal(init.upstream, null);
  const det = parseStatus('# branch.oid abc\0# branch.head (detached)\0');
  assert.equal(det.detached, true); assert.equal(det.branch, null);
});

test('parseLog', () => {
  const text = 'h1\x1fAda\x1fada@x\x1f2026-01-02T03:04:05+00:00\x1fFirst: with | pipes\x1e\nh2\x1fBob\x1fb@x\x1f2026-01-01T00:00:00+00:00\x1f\x1e\n';
  assert.deepEqual(parseLog(text), [
    { hash: 'h1', author: 'Ada', email: 'ada@x', date: '2026-01-02T03:04:05+00:00', subject: 'First: with | pipes' },
    { hash: 'h2', author: 'Bob', email: 'b@x', date: '2026-01-01T00:00:00+00:00', subject: '' },
  ]);
  assert.deepEqual(parseLog(''), []);
});

test('parseBranches', () => {
  const text = ['refs/heads/main\x1fabc\x1forigin/main\x1f*', 'refs/heads/dev\x1fdef\x1f\x1f ', 'refs/remotes/origin/HEAD\x1fabc\x1f\x1f ', 'refs/remotes/origin/main\x1fabc\x1f\x1f '].join('\n') + '\n';
  assert.deepEqual(parseBranches(text), {
    current: 'main',
    local: [{ name: 'main', hash: 'abc', upstream: 'origin/main' }, { name: 'dev', hash: 'def', upstream: null }],
    remote: [{ name: 'origin/main', hash: 'abc' }],
  });
});

test('binary and utf-8 detection', () => {
  assert.equal(isBinary(Buffer.from('hello\nworld')), false);
  assert.equal(isBinary(Buffer.from([0x41, 0, 0x42])), true);
  const late = Buffer.alloc(9000, 0x41); late[8500] = 0;
  assert.equal(isBinary(late), false); // only the first 8 KB is checked
  assert.equal(decodeUtf8(Buffer.from('héllo ✓', 'utf8')), 'héllo ✓');
  assert.equal(decodeUtf8(Buffer.from([0xff, 0xfe, 0x41])), null);
});

test('gitError explains disabled credential prompts', () => {
  assert.match(gitError('fatal: could not read Username for \'https://x\': terminal prompts disabled\n', 128), /GIT_TERMINAL_PROMPT=0/);
  assert.match(gitError('git@x: Permission denied (publickey).\nfatal: Could not read from remote repository.', 128), /SSH key/);
  assert.equal(gitError('Receiving objects: 10%\rReceiving objects: 100%\nfatal: boom\n', 1), 'fatal: boom');
  assert.equal(gitError('', 2), 'git exited with code 2');
});

test('gitCommand quotes everything and disables prompts', () => {
  const c = gitCommand("/tmp/it's", ['add', '--', '$(id)', 'a b']);
  assert.ok(c.startsWith(`cd '/tmp/it'\\''s' && `));
  assert.match(c, /GIT_TERMINAL_PROMPT=0/);
  assert.ok(c.endsWith(`'add' '--' '$(id)' 'a b'`));
  assert.match(c, /--literal-pathspecs/);
});
