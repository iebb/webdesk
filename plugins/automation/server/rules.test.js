import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanWatch, findings, lasted, message, step } from './rules.js';
import { cleanWhen, next } from './schedule.js';

const GB = 1024 ** 3;
const sample = ({ disk = 50, mem = 50, load = 0.5 } = {}) => ({ sample: { disks: [{ mount: '/', used: disk * GB, total: 100 * GB }], mem: { used: mem, total: 100 }, load: [9, load * 4, 9], cores: 4 } });
/** Feed check results one by one -> what was reported after each. */
function run(watch, results) {
  const counts = {}, open = {};
  return results.map((r) => { const s = step(counts, open, findings(watch, r), !!(r.down || r.problem)); for (const f of s.opened) open[f.key] = f; for (const k of s.closed) delete open[k]; return [...s.opened.map((f) => '+' + f.key), ...s.closed.map((k) => '-' + k)].join(' '); });
}

test('down: only after two failed checks, over at the first answer', () => {
  const w = cleanWatch({}), down = { down: 'refused' };
  assert.deepEqual(run(w, [{}, down, {}, down, down, down, {}, {}]), ['', '', '', '', '+down|', '', '-down|', '']);
});
test('a disk near its limit does not flap, and a reboot does not hide it', () => {
  const w = cleanWatch({ disk: 90 }), d = (n) => sample({ disk: n });
  assert.deepEqual(run(w, [d(95), d(95), d(89), d(89), { down: 'x' }, { down: 'x' }, d(95), d(80), d(80)]), ['', '+disk|/', '', '', '', '+down|', '-down|', '', '-disk|/']);
});
test('memory has to stay high; load counts in cores; an unmounted disk is over', () => {
  assert.deepEqual(run(cleanWatch({ mem: 95 }), Array(6).fill(sample({ mem: 97 }))), ['', '', '', '', '+mem|', '']);
  assert.deepEqual(run(cleanWatch({ load: 2 }), [sample({ load: 2.1 }), sample({ load: 2.1 }), sample({ load: 1.9 }), sample({ load: 1 }), sample({ load: 1 })]), ['', '+load|', '', '', '-load|']);
  const gone = sample(); gone.sample.disks = [];
  assert.deepEqual(run(cleanWatch({ disk: 10 }), [sample(), sample(), gone]), ['', '+disk|/', '-disk|/']);
});
test('limits: blank is off, odd values are bounded', () => {
  assert.deepEqual(cleanWatch({ down: false, disk: '', mem: 'x', load: -1 }), { down: false, disk: null, mem: null, load: null });
  assert.deepEqual(cleanWatch({ disk: 400, mem: '80' }), { down: true, disk: 100, mem: 80, load: null });
  assert.deepEqual(run(cleanWatch({ down: false }), [{ down: 'x' }, { down: 'x' }, { down: 'x' }]), ['', '', '']);
});
test('messages say what, where and how much', () => {
  assert.equal(message('Web', { rule: 'disk', subject: '/data', value: 91.6, free: 8.1 * GB }), '🟠 Web: disk /data is 92% full (8.1 GB left).');
  assert.equal(message('Web', { rule: 'down', value: 'Connection refused.' }), '🔴 Web is down: Connection refused.');
  assert.equal(message('Web', { rule: 'down', at: 0, ended: 12 * 60_000 }, true), '🟢 Web is back after 12 min.');
  assert.deepEqual([20_000, 5 * 3_600_000, 3 * 86_400_000].map(lasted), ['less than a minute', '5 h', '3 days']);
});

const at = (s) => Date.parse(s), iso = (ms) => new Date(ms).toISOString().slice(0, 16);
test('a daily time is the clock where the user lives, also when clocks change', () => {
  const w = cleanWhen({ kind: 'days', at: '8:00', days: [0, 1, 2, 3, 4, 5, 6], tz: 'Europe/Madrid' });
  assert.equal(iso(next(w, at('2026-12-24T06:59Z'))), '2026-12-24T07:00'); assert.equal(iso(next(w, at('2026-12-24T07:00Z'))), '2026-12-25T07:00');
  assert.equal(iso(next(w, at('2027-03-27T12:00Z'))), '2027-03-28T06:00', 'summer time began that night'); assert.equal(iso(next(w, at('2027-10-30T12:00Z'))), '2027-10-31T07:00', 'and ended');
  const night = cleanWhen({ kind: 'days', at: '02:30', days: [0, 1, 2, 3, 4, 5, 6], tz: 'Europe/Madrid' });
  assert.equal(iso(next(night, at('2027-03-27T12:00Z'))), '2027-03-28T01:30', '02:30 does not exist: an hour later on the clock'); 
  for (const tz of ['Asia/Kolkata', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC']) { const t = next(cleanWhen({ ...w, tz }), at('2026-12-24T12:00Z')); assert.equal(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(t), '08:00', tz); }
});
test('weekdays, intervals and nonsense', () => {
  const w = cleanWhen({ kind: 'days', at: '09:30', days: [5, 1, 1, 9], tz: 'Asia/Tokyo' }); assert.deepEqual(w.days, [1, 5]);
  assert.equal(iso(next(w, at('2026-12-24T12:00Z'))), '2026-12-25T00:30'); assert.equal(iso(next(w, at('2026-12-25T12:00Z'))), '2026-12-28T00:30');
  assert.equal(next(cleanWhen({ kind: 'hours', every: 6 }), 0), 6 * 3_600_000);
  for (const bad of [{}, { kind: 'days', at: '25:00', days: [1] }, { kind: 'days', at: '08:00', days: [] }, { kind: 'hours', every: 0.01 }]) assert.throws(() => cleanWhen(bad), { status: 400 });
  assert.equal(cleanWhen({ kind: 'days', at: '08:00', days: [1], tz: 'Nowhere/Land' }).tz, 'UTC');
});
