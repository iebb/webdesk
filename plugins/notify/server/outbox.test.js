import test from 'node:test';
import assert from 'node:assert/strict';
import { outbox } from './outbox.js';

const until = async (ok, what) => { for (let i = 0; i < 300; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 5)); } assert.fail('timed out: ' + what); };
/** An outbox to a service that fails while down() says so. */
function make({ base = 10, left = [] } = {}) {
  const s = { got: [], tries: 0, error: null, saved: left };
  s.box = outbox({ base, load: () => s.saved.slice(), save: (q) => { s.saved = q.slice(); }, deliver: async (t) => { s.tries++; if (s.error) throw s.error; s.got.push(t); } });
  return s;
}
const err = (message, extra) => Object.assign(new Error(message), extra);

test('a message waits out an outage, and everything arrives once and in order', async () => {
  const s = make(); s.error = err('it answered with 503');
  s.box.push('down'); s.box.push('still down'); await until(() => s.tries > 2, 'several tries');
  assert.deepEqual([s.got.length, s.box.status()], [0, { waiting: 2, problem: 'it answered with 503' }]);
  s.error = null; await until(() => s.got.length === 2, 'both'); s.box.push('up'); await until(() => s.got.length === 3, 'the third');
  assert.deepEqual(s.got, ['down', 'still down', 'up']); assert.deepEqual(s.box.status(), { waiting: 0, problem: '' });
  assert.deepEqual(s.saved, [], 'nothing left behind');
});

test('messages survive a restart, and say so when they are late', async () => {
  const a = make({ base: 1e6 }); a.error = err('no answer'); a.box.push('Web is down'); await until(() => a.saved.length === 1, 'kept');
  const b = make({ left: [{ ...a.saved[0], at: Date.now() - 3_600_000 }] });
  await until(() => b.got.length, 'sent after the restart'); assert.match(b.got[0], /^Web is down\n⏱ This is from \d{4}-\d\d-\d\d \d\d:\d\d UTC\. It could not be sent earlier\.$/); assert.deepEqual(b.saved, []);
  const c = make({ left: [{ at: Date.now() - 25 * 3_600_000, text: 'old news' }, { at: Date.now(), text: 'new' }] }); await until(() => c.got.length, 'the new one'); assert.deepEqual(c.got, ['new']);
});

test('a message that is refused for good does not hold up the others; a wait the service asks for is kept', async () => {
  const s = make(); s.error = err('it answered with 400', { refused: true }); s.box.push('bad'); await until(() => s.box.status().waiting === 0, 'dropped');
  s.error = null; s.box.push('good'); await until(() => s.got.length === 1, 'good'); assert.deepEqual(s.got, ['good']);
  s.error = err('it answered with 429', { after: 150 }); s.box.push('later'); await until(() => s.tries === 3, 'tried'); s.error = null; const t = Date.now(); s.box.push('and this'); await until(() => s.got.length === 3, 'both'); assert.ok(Date.now() - t > 100, 'also when another message comes in'); assert.equal(s.tries, 5);
});

test('a flood is spread out, not dropped; clearing forgets it', async () => {
  const s = make(); for (let i = 0; i < 40; i++) s.box.push('m' + i);
  await until(() => s.got.length === 30, 'the first 30'); await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual([s.got.length, s.box.status().waiting, s.saved.length], [30, 10, 10]);
  s.box.clear(); assert.deepEqual([s.box.status().waiting, s.saved.length], [0, 0]);
});
