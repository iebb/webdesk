// Colors for plain terminal output: errors, warnings, results, times, addresses and paths. Only text the
// program left uncolored is touched, and only on screen: what you copy, and what is recorded, stays the same.
// Settings → Appearance turns it off (data-termhl="off" on <html>).
const RULES = {
  link: [/\bhttps?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]}]/],
  time: [/\b\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?\b/, /\b\d\d:\d\d:\d\d(?:[.,]\d+)?\b/],
  bad: [
    /\b(?:ERROR|ERR|FATAL|CRITICAL|CRIT|PANIC|FAILED|FAILURE)\b/, /\b(?:[Ee]rror|[Ff]atal|[Pp]anic|[Ff]ailed)(?=[:\]])/, /(?<=\blevel=)(?:error|fatal|panic)\b/,
    /\b(?:[Pp]ermission denied|[Aa]ccess denied|[Cc]onnection (?:refused|reset|timed out)|[Nn]o such file or directory|[Cc]ommand not found|[Ss]egmentation fault|[Nn]o space left on device)\b/,
    /(?<=\bHTTP\/\d(?:\.\d)?"? )[45]\d\d\b/,
  ],
  warn: [/\b(?:WARN(?:ING)?|DEPRECATED)\b/, /\b[Ww]arn(?:ing)?(?=[:\]])/, /(?<=\blevel=)warn(?:ing)?\b/],
  good: [/\b(?:OK|PASS(?:ED)?|SUCCESS)\b/, /\bactive \(running\)/, /(?<=\bHTTP\/\d(?:\.\d)?"? )2\d\d\b/],
  info: [/\b(?:INFO|NOTICE|DEBUG)\b/, /(?<=\blevel=)(?:info|debug)\b/, /(?<=\bHTTP\/\d(?:\.\d)?"? )3\d\d\b/],
  addr: [/(?<![\w.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{1,5})?(?![\w]|\.\d)/],
  path: [/(?<![\p{L}\p{N}_./:~@-])(?:~|\.{1,2})?\/(?:[\p{L}\p{N}_.@%+=~-]+\/)*[\p{L}\p{N}_.@%+=~-]+\/?/],
};
const KINDS = Object.keys(RULES);
// One pattern for all: the leftmost match wins, and at the same place the kind listed first.
const PATTERN = new RegExp(KINDS.map((k) => `(?<${k}>${RULES[k].map((r) => r.source).join('|')})`).join('|'), 'gu');

/** What to color in a line of text: [{ start, end, kind }]. */
export const highlights = (text) => Array.from(text.matchAll(PATTERN), (m) => ({ start: m.index, end: m.index + m[0].length, kind: KINDS.find((k) => m.groups[k] !== undefined) }));

const COLOR = { link: 'Blue', bad: 'Red', warn: 'Yellow', good: 'Green', info: 'Cyan', addr: 'Blue', path: 'Magenta' };
function palette(term) {
  const root = document.documentElement, dark = root.dataset.scheme !== 'light', theme = term.options.theme || {};
  const pick = (name) => theme[dark ? 'bright' + name : name.toLowerCase()];
  const all = { ...Object.fromEntries(Object.entries(COLOR).map(([k, n]) => [k, pick(n)])), time: getComputedStyle(root).getPropertyValue('--muted').trim() };
  return Object.fromEntries(Object.entries(all).filter(([, c]) => /^#[0-9a-f]{6}$/i.test(c || '')));
}

export function attachHighlights(term) {
  let frame = 0, rows = [], colors = palette(term); // rows: { marker, marks, key }
  const cell = term.buffer.active.getNullCell();
  // Marks go before their marker: xterm finds a mark by its marker's line, and a disposed marker has none.
  const drop = (r) => { for (const m of r.marks) m.dispose(); r.marker.dispose(); };
  const clear = () => { cancelAnimationFrame(frame); frame = 0; rows.forEach(drop); rows = []; };

  /** The spans to color on each screen row of one line of output, which may wrap over several rows. */
  function spansOf(buffer, from, to) {
    let text = ''; const at = []; // for each UTF-16 unit of text: which cell it is in
    for (let y = from; y < to; y++) {
      const line = buffer.getLine(y);
      for (let x = 0; x < line.length; x++) {
        line.getCell(x, cell); const w = cell.getWidth(); if (!w) continue; // the second half of a wide character
        const s = cell.getChars() || ' ', c = { y, x, w, plain: cell.isAttributeDefault() };
        for (let i = 0; i < s.length; i++) at.push(c);
        text += s;
      }
    }
    const out = new Map(); let last = null;
    for (const m of highlights(text)) for (let i = m.start; i < m.end; i++) {
      const c = at[i]; if (!c.plain || c === at[i - 1] || !colors[m.kind]) continue;
      if (last && last.kind === m.kind && last.y === c.y && last.x + last.width === c.x) { last.width += c.w; continue; }
      last = { y: c.y, x: c.x, width: c.w, kind: m.kind };
      if (!out.has(c.y)) out.set(c.y, []);
      out.get(c.y).push(last);
    }
    return out;
  }

  function refresh() {
    frame = 0;
    const b = term.buffer.active;
    if (b.type !== 'normal') return clear(); // full-screen programs draw their own colors
    const old = new Map(rows.filter((r) => !r.marker.isDisposed).map((r) => [r.marker.line, r])), top = b.viewportY, end = Math.min(top + term.rows, b.length), cursor = b.baseY + b.cursorY;
    rows = [];
    let y = top; while (y > 0 && top - y < 3 && b.getLine(y).isWrapped) y--; // a little context for a line cut off at the top
    while (y < end) {
      const from = y++; while (y < end && b.getLine(y).isWrapped) y++;
      for (const [row, spans] of spansOf(b, from, y)) {
        if (row < top) continue;
        const key = spans.map((s) => `${s.x}:${s.width}:${s.kind}`).join(), have = old.get(row);
        if (have?.key === key) { old.delete(row); rows.push(have); continue; }
        const marker = term.registerMarker(row - cursor); if (!marker) continue;
        rows.push({ marker, key, marks: spans.map((s) => term.registerDecoration({ marker, x: s.x, width: s.width, foregroundColor: colors[s.kind] })).filter(Boolean) });
      }
    }
    for (const r of old.values()) drop(r);
  }
  const on = () => document.documentElement.dataset.termhl !== 'off';
  const schedule = () => { if (!frame && on()) frame = requestAnimationFrame(refresh); };
  const restart = () => { clear(); colors = palette(term); schedule(); };
  const subs = [term.onWriteParsed(schedule), term.onScroll(schedule), term.onResize(restart), term.buffer.onBufferChange(restart)];
  schedule();
  return { restart, dispose() { clear(); for (const s of subs) s.dispose(); } };
}
