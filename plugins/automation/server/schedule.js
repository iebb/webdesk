// When a scheduled task runs next. Pure.
//   when: { kind: 'days', at: '08:00', days: [1, 2, 3, 4, 5], tz: 'Europe/Madrid' }   days: 0 = Sunday; a clock time where the user lives
//       | { kind: 'hours', every: 6 }
const DAY = 86_400_000;
export const HOURS = [1, 2, 3, 4, 6, 8, 12];

export function cleanWhen(w = {}) {
  if (w.kind === 'hours') { const n = Number(w.every); if (!HOURS.includes(n)) throw Object.assign(new Error('Pick how often it runs.'), { status: 400 }); return { kind: 'hours', every: n }; }
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(w.at || '')), days = [...new Set((Array.isArray(w.days) ? w.days : []).map(Number).filter((d) => d >= 0 && d <= 6))].sort();
  if (!m || !days.length) throw Object.assign(new Error('Pick a time and at least one day.'), { status: 400 });
  let tz = String(w.tz || 'UTC'); try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { tz = 'UTC'; }
  return { kind: 'days', at: `${m[1].padStart(2, '0')}:${m[2]}`, days, tz };
}

/** The clock in a time zone at a moment, as if it were UTC. */
function wall(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}
/** The moment a clock in tz shows this. On the day clocks go forward, a time that is skipped becomes the one just after. */
function moment(clock, tz) {
  let t = clock - (wall(clock, tz) - clock);
  t = clock - (wall(t, tz) - t);
  return wall(t, tz) < clock ? t + (clock - wall(t, tz)) : t;
}
/** The first time after `after` (ms). */
export function next(when, after) {
  if (when.kind === 'hours') return after + when.every * 3_600_000;
  const [h, m] = when.at.split(':').map(Number), today = Math.floor(wall(after, when.tz) / DAY) * DAY;
  for (let i = 0; i < 9; i++) {
    const day = today + i * DAY;
    if (!when.days.includes(new Date(day).getUTCDay())) continue;
    const t = moment(day + (h * 60 + m) * 60_000, when.tz);
    if (t > after) return t;
  }
  return after + DAY;
}
