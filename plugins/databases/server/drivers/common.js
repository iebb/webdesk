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

// ---------------- SQL helpers ----------------
/** Remove comments and string literals, so keywords can be checked without being fooled by them. */
export function stripSql(sql) {
  return String(sql)
    .replace(/'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.|"")*"|`[^`]*`/g, "''")
    .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(--|#)[^\n]*/g, ' ');
}
const READ_START = /^\s*(select|show|describe|desc|explain|with|values|table|pragma)\b/i;
/** For the read-only path: one statement that only reads. The database enforces it too. */
export function assertReadOnlySql(sql, dialect) {
  const s = stripSql(sql).trim().replace(/;\s*$/, '');
  if (!s) throw err('The query is empty.');
  if (s.includes(';')) throw err('Run one statement at a time in read-only mode.');
  if (!READ_START.test(s) || (dialect !== 'sqlite' && /^\s*pragma\b/i.test(s))) throw err('Only reading statements (SELECT, SHOW, DESCRIBE, EXPLAIN, WITH) are allowed without “Allow changes”.');
  if (/\binto\s+(outfile|dumpfile)\b|\bfor\s+update\b|\block\s+in\s+share\s+mode\b/i.test(s)) throw err('That statement writes or locks; it is not allowed in read-only mode.');
}
export const looksLikeWrite = (sql) => !READ_START.test(stripSql(sql).trim());
