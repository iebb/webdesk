import test from 'node:test';
import assert from 'node:assert/strict';
import { highlights } from './term-highlight.js';

const found = (s) => highlights(s).map((m) => `${m.kind}:${s.slice(m.start, m.end)}`);

test('finds errors, times, addresses and paths', () => {
  assert.deepEqual(found('2026-12-24T10:00:01.5Z ERROR [db] connect 10.0.0.5:5432: Connection refused'), ['time:2026-12-24T10:00:01.5Z', 'bad:ERROR', 'addr:10.0.0.5:5432', 'bad:Connection refused']);
  assert.deepEqual(found('10.1.2.3 - - "GET /api/items HTTP/1.1" 404 12'), ['addr:10.1.2.3', 'path:/api/items', 'bad:404']);
  assert.deepEqual(found('level=warn msg="retry" file=~/a'), ['warn:warn', 'path:~/a']);
  assert.deepEqual(found('cat: /etc/shadow: Permission denied'), ['path:/etc/shadow', 'bad:Permission denied']);
  assert.deepEqual(found('see https://example.com/a?b=1, or ./docs/日本語.md'), ['link:https://example.com/a?b=1', 'path:./docs/日本語.md']);
  assert.deepEqual(found('Active: active (running) since 10:22:33'), ['good:active (running)', 'time:10:22:33']);
});

test('leaves ordinary text alone', () => {
  for (const s of ['no errors found', 'and/or 1/2 24/12/2026', 'version 1.2.3.4.5', '999.1.1.1', 'the error was small', 'BOOKING okay', 'a: b, c', '//', 'user@host:~']) assert.deepEqual(found(s), [], s);
});

test('stays fast on long, awkward lines', () => {
  const t = performance.now();
  for (const s of ['/'.repeat(20000), 'a/'.repeat(20000), '/a'.repeat(20000), '1.'.repeat(20000), 'http://' + '.'.repeat(20000), '~'.repeat(20000)]) highlights(s);
  assert.ok(performance.now() - t < 1500, `${Math.round(performance.now() - t)} ms`);
});
