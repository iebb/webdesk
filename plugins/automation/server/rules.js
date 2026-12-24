// When something counts as a problem, and when it is over. Pure.
//   watch:   { down: true, disk: 90, mem: 95, load: null }   limits in %, load in multiples of the cores; null = off
//   finding: { rule, subject, value, limit, bad }             bad: true | false | null (in between: leave it as it is)

export const DEFAULTS = { down: true, disk: 90, mem: 95, load: null };
// How many checks in a row before it is a problem, or over: one odd reading is neither.
const BAD_FOR = { down: 2, disk: 2, mem: 5, load: 2, setup: 3 }, OK_FOR = { down: 1, disk: 2, mem: 2, load: 2, setup: 1 };
const limitOf = (v, lo, hi) => { const n = Number(v); return v === null || v === '' || v === undefined || !Number.isFinite(n) || n <= 0 ? null : Math.min(hi, Math.max(lo, n)); };
export const cleanWatch = (w = {}) => ({ down: w.down !== false, disk: limitOf(w.disk, 1, 100), mem: limitOf(w.mem, 1, 100), load: limitOf(w.load, 0.1, 100) });

const judge = (value, limit, slack) => (value >= limit ? true : value < limit - slack ? false : null);

/** What the result of one check says: { down: why } | { problem: why } | { sample } | {} (it answers, nothing more is known). */
export function findings(watch, r) {
  const out = [];
  if (r.problem) return [{ rule: 'setup', subject: '', value: r.problem, limit: null, bad: true }]; // it can't be watched as things are
  out.push({ rule: 'setup', subject: '', value: '', limit: null, bad: false });
  if (watch.down) out.push({ rule: 'down', subject: '', value: r.down || '', limit: null, bad: !!r.down });
  if (r.down || !r.sample) return out;
  const s = r.sample;
  if (watch.disk) for (const d of s.disks) { const v = d.total ? 100 * d.used / d.total : 0; out.push({ rule: 'disk', subject: d.mount, value: v, free: d.total - d.used, limit: watch.disk, bad: judge(v, watch.disk, 2) }); }
  if (watch.mem && s.mem?.total && s.mem.used != null) { const v = 100 * s.mem.used / s.mem.total; out.push({ rule: 'mem', subject: '', value: v, limit: watch.mem, bad: judge(v, watch.mem, 5) }); }
  if (watch.load && s.load?.length > 1) { const v = s.load[1] / (s.cores || 1); out.push({ rule: 'load', subject: '', value: v, limit: watch.load, bad: judge(v, watch.load, watch.load * 0.2) }); }
  return out;
}

/**
 * Compare with what was open. counts (kept between calls) remembers how often in a row something was seen.
 * -> { opened: [finding], closed: [key] }. A host that is down keeps its other problems: nothing is known about them.
 */
export function step(counts, open, found, unknown) {
  const opened = [], closed = [], keys = new Set();
  for (const f of found) {
    const key = f.rule + '|' + f.subject; keys.add(key);
    const c = counts[key] ||= { bad: 0, ok: 0 };
    if (f.bad === null) { c.bad = 0; c.ok = 0; continue; }
    c.bad = f.bad ? c.bad + 1 : 0; c.ok = f.bad ? 0 : c.ok + 1;
    if (f.bad && !open[key] && c.bad >= BAD_FOR[f.rule]) opened.push({ ...f, key });
    if (!f.bad && open[key] && c.ok >= OK_FOR[f.rule]) closed.push(key);
  }
  if (!unknown) for (const key of Object.keys(open)) if (!keys.has(key)) closed.push(key); // a disk that is gone, a rule turned off
  for (const key of Object.keys(counts)) if (!keys.has(key) && !unknown) delete counts[key];
  return { opened, closed };
}

const pct = (n) => `${Math.round(n)}%`;
const size = (n) => { const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${u[i]}`; };
export const lasted = (ms) => { const m = Math.round(ms / 60_000); return m < 1 ? 'less than a minute' : m < 90 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`; };
const TEXT = {
  down: (n, p) => `🔴 ${n} is down: ${p.value}`,
  disk: (n, p) => `🟠 ${n}: disk ${p.subject} is ${pct(p.value)} full (${size(p.free)} left).`,
  mem: (n, p) => `🟠 ${n}: ${pct(p.value)} of its memory is in use.`,
  load: (n, p) => `🟠 ${n}: load is ${p.value.toFixed(1)}× its cores.`,
  setup: (n, p) => `⚪ ${n} can't be watched: ${p.value}`,
};
const OVER = {
  down: (n, p) => `🟢 ${n} is back after ${lasted(p.ended - p.at)}.`, disk: (n, p) => `🟢 ${n}: disk ${p.subject} has room again.`,
  mem: (n) => `🟢 ${n}: memory is back to normal.`, load: (n) => `🟢 ${n}: load is back to normal.`, setup: (n) => `🟢 ${n} can be watched again.`,
};
/** The message that is sent. */
export const message = (name, p, over) => (over ? OVER : TEXT)[p.rule](name, p);
