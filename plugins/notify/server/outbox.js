// Messages on their way out. A message leaves the queue when the other side has taken it, so an outage there, or a
// restart of webdesk, delays it but doesn't lose it. It is given up after a day, or when it is refused for good.
const MINUTE = 60_000, KEEP_MS = 24 * 60 * MINUTE, MAX = 200, PER_MINUTE = 30, LATE_MS = 5 * MINUTE;

/**
 * deliver(text, event): sends one message. Throws when that failed; with .refused if it will never be taken,
 *                       with .after (ms) if the other side said when to come back.
 * load() -> messages left from before; save(messages): called when messages have to wait, and when they are gone.
 */
export function outbox({ deliver, load = () => [], save = () => {}, log = () => {}, base = 5000 }) {
  const wait = [1, 6, 24, 120].map((n) => n * base); // 5 s, 30 s, 2 min, then every 10 min
  let queue = load(), kept = queue.length > 0, timer = null, sending = false, fails = 0, again = 0, problem = '', sent = [];

  const plan = (ms) => { clearTimeout(timer); timer = setTimeout(pump, ms); timer.unref?.(); };
  const keep = () => { if (queue.length || kept) { kept = queue.length > 0; save(queue); } };
  const text = (m, now) => (now - m.at < LATE_MS ? m.text : `${m.text}\n⏱ This is from ${new Date(m.at).toISOString().slice(0, 16).replace('T', ' ')} UTC. It could not be sent earlier.`);

  async function pump() {
    if (sending) return;
    sending = true; clearTimeout(timer);
    try {
      while (queue.length) {
        const m = queue[0], now = Date.now(), done = () => { if (queue[0] === m) queue.shift(); };
        if (now - m.at > KEEP_MS) { log('gave up on a message after a day'); done(); continue; }
        sent = sent.filter((t) => now - t < MINUTE);
        if (sent.length >= PER_MINUTE) { plan(sent[0] + MINUTE - now); break; }
        try { await deliver(text(m, now), m.event); } catch (e) {
          problem = e.message; log('could not send a message:', e.message);
          if (e.refused) { done(); continue; }
          again = Date.now() + Math.max(e.after || 0, base); // the earliest next try, also when a new message comes in
          plan(Math.max(e.after || 0, wait[Math.min(fails++, wait.length - 1)]));
          break;
        }
        sent.push(now); fails = 0; problem = ''; done();
      }
    } finally { sending = false; if (kept || fails || queue.length) keep(); }
  }

  if (queue.length) plan(base);
  return {
    push(t, event) {
      queue.push({ at: Date.now(), text: t, event }); if (queue.length > MAX) queue.shift();
      if (!fails) pump(); else { keep(); plan(Math.max(0, again - Date.now())); } // while it is down, not at every message
    },
    /** Try again now, for example because the address was changed. */
    now() { fails = 0; problem = ''; return pump(); },
    clear() { clearTimeout(timer); queue = []; fails = 0; problem = ''; keep(); },
    status: () => ({ waiting: queue.length, problem }),
  };
}
