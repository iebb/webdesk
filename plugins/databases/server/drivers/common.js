// Shared by the database drivers: cell formatting and SQL read-only checks.

const MAX_CELL = 4000;
export const TIMEOUT_MS = 30_000;
export const err = (message, status = 400) => Object.assign(new Error(message), { status });

export function cell(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof Date) return isNaN(v) ? String(v) : v.toISOString();
  if (Buffer.isBuffer(v)) return v.length <= 64 ? '0x' + v.toString('hex') : `<${v.length} bytes>`;
  if (typeof v === 'object') { const s = JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x)); return s.length > MAX_CELL ? s.slice(0, MAX_CELL) + '…' : s; }
  if (typeof v === 'string' && v.length > MAX_CELL) return v.slice(0, MAX_CELL) + '…';
  return v;
}

/** Fails a query whose answer is too large to hold, before it fills the memory. stop() closes the connection. */
export const MAX_BYTES = 64 << 20;
export const tooLarge = () => err(`The answer is larger than ${MAX_BYTES >> 20} MB. Ask for fewer rows or columns.`);
export function limitBytes(stream, stop) { let n = 0; stream.on('data', (d) => { const was = n; n += d.length; if (was <= MAX_BYTES && n > MAX_BYTES) stop(); }); }

// ---------------- SQL helpers ----------------
/**
 * A statement without its comments and quoted text, so keywords can be checked without being fooled by them.
 * Every database reads quotes and comments its own way: what is a string for one is code for another.
 * backslash: does \' stay inside a string? In MySQL that depends on a setting (NO_BACKSLASH_ESCAPES).
 */
export function stripSql(sql, dialect = 'mysql', backslash = dialect === 'mysql') {
  const s = String(sql), my = dialect === 'mysql', pg = dialect === 'postgres';
  let out = '', i = 0;
  const past = (end, from) => { const j = s.indexOf(end, from); i = j < 0 ? s.length : j + end.length; };
  while (i < s.length) {
    const ch = s[i], two = s.slice(i, i + 2), before = s.slice(Math.max(0, i - 2), i);
    if (ch === "'" || ch === '"' || (ch === '`' && !pg)) {
      const escapes = ch !== '`' && (backslash || (pg && ch === "'" && /(^|[^\w$\x80-\uffff])e$/i.test(before))); // PostgreSQL: only E'…'
      for (i++; i < s.length; i++) { if (escapes && s[i] === '\\') i++; else if (s[i] === ch && s[++i] !== ch) break; } // a doubled quote stays inside
      out += "''";
    } else if (ch === '[' && dialect === 'sqlite') { past(']', i); out += "''";
    } else if (pg && ch === '$' && !/[\w$\x80-\uffff]$/.test(before) && /^\$([a-z_\x80-\uffff][\w\x80-\uffff]*)?\$/i.test(s.slice(i, i + 80))) {
      const tag = s.slice(i, s.indexOf('$', i + 1) + 1); past(tag, i + tag.length); out += "''";
    } else if ((my && ch === '#') || (two === '--' && (!my || i + 2 >= s.length || /[\s\x00-\x1f]/.test(s[i + 2])))) {
      const end = s.slice(i).search(pg ? /[\r\n]/ : /\n/); i = end < 0 ? s.length : i + end; out += ' ';
    } else if (two === '/*') {
      if (my && /^\/\*M?!/.test(s.slice(i, i + 4))) out += ' /*! '; // MySQL runs what is in it
      if (!pg) past('*/', i + 2);
      else for (let depth = 0; i < s.length;) { const t = s.slice(i, i + 2); if (t === '/*') depth++; else if (t === '*/') depth--; else { i++; continue; } i += 2; if (!depth) break; } // these nest
      out += ' ';
    } else { out += ch; i++; }
  }
  return out;
}
const WRITES_FILE = /\binto\s+(outfile|dumpfile)\b/i;
const READ_START = /^\s*(select|show|describe|desc|explain|with|values|table|pragma)\b/i;
/** For the read-only path: one statement that only reads. The database enforces it too, except for MySQL's INTO OUTFILE. */
export function assertReadOnlySql(sql, dialect) {
  const s = stripSql(sql, dialect).trim().replace(/;\s*$/, '');
  if (!s) throw err('The query is empty.');
  if (s.includes(';')) throw err('Run one statement at a time in read-only mode.');
  if (!READ_START.test(s) || (dialect !== 'sqlite' && /^\s*pragma\b/i.test(s))) throw err('Only reading statements (SELECT, SHOW, DESCRIBE, EXPLAIN, WITH) are allowed without “Allow changes”.');
  if (dialect === 'mysql' && s.includes('/*!')) throw err('Comments that MySQL runs, /*! … */, are not allowed in read-only mode.');
  if (WRITES_FILE.test(s) || (dialect === 'mysql' && WRITES_FILE.test(stripSql(sql, dialect, false))) || /\bfor\s+update\b|\block\s+in\s+share\s+mode\b/i.test(s)) throw err('That statement writes or locks; it is not allowed in read-only mode.');
}
export const looksLikeWrite = (sql) => !READ_START.test(stripSql(sql).trim());
