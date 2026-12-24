// SQLite, through the sqlite3 CLI on an SSH host.
import { TIMEOUT_MS, assertReadOnlySql, cell, err, stripSql } from './common.js';

const sq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
/** sqlite3 -json prints one JSON array per statement, back to back: split them, respecting strings. */
export function parseConcatJson(out) {
  const values = []; let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '[' || ch === '{') { if (depth++ === 0) start = i; }
    else if (ch === ']' || ch === '}') { if (--depth === 0 && start >= 0) { values.push(JSON.parse(out.slice(start, i + 1))); start = -1; } }
  }
  return values;
}
function sqliteRun(conn, sql, { write }) {
  if (!conn.ssh) throw err('This SQLite database is on an SSH host that is not available.');
  const file = String(conn.config.path || '');
  if (!file.startsWith('/') || file.includes('\0')) throw err('Set the absolute path of the database file.');
  // Dot-commands (.shell, .system, .load …) never reach sqlite3; -safe also blocks ATTACH and extensions.
  if (String(sql).split('\n').some((l) => /^\s*\./.test(l))) throw err('Dot-commands are not allowed; write SQL only.');
  const cmd = `sqlite3 -safe -bail -json ${write ? '' : '-readonly '}${sq(file)}`;
  return conn.ssh(cmd, { stdin: String(sql).trim() + '\n', timeoutS: TIMEOUT_MS / 1000 });
}
const sqliteErr = (r) => {
  const e = (r.stderr || '').trim();
  if (/unknown option.*-safe|-safe.*unknown/i.test(e)) return err('This host’s sqlite3 is too old (3.37 or newer is needed for safe mode).');
  if (r.exit_code === 127 || /not found/.test(e)) return err('sqlite3 is not installed on that host.');
  return err(e.replace(/^(Error|Parse error)[^:]*:\s*/i, '').slice(0, 500) || `sqlite3 exited with ${r.exit_code}`);
};
export const sqlite = {
  async schema(conn) {
    const r = await sqliteRun(conn, "SELECT m.name AS t, m.type AS k, p.name AS c, p.type AS ty, p.pk AS pk FROM sqlite_schema m LEFT JOIN pragma_table_info(m.name) p WHERE m.type IN ('table','view') AND m.name NOT LIKE 'sqlite_%' ORDER BY m.name, p.cid;", { write: false });
    if (r.exit_code) throw sqliteErr(r);
    const rows = parseConcatJson(r.stdout).flat(), items = [];
    for (const x of rows) {
      let it = items.find((y) => y.name === x.t);
      if (!it) items.push(it = { name: x.t, type: x.k, columns: [] });
      if (x.c != null) it.columns.push({ name: x.c, type: x.ty || '', key: x.pk ? 'PRI' : undefined });
    }
    return { database: conn.config.path, items };
  },
  async query(conn, text, { write = false, limit = 500 } = {}) {
    if (!write) assertReadOnlySql(text, 'sqlite');
    const t0 = Date.now();
    // Read queries are wrapped with a LIMIT so a huge table never overflows the SSH output cap.
    const body = text.trim().replace(/;\s*$/, '');
    const wrapped = /^\s*(select|with|values)\b/i.test(stripSql(body, 'sqlite')) ? `SELECT * FROM (${body}\n) LIMIT ${limit + 1};` : body + ';';
    const r = await sqliteRun(conn, write ? `${body};\nSELECT changes() AS changed_rows;` : wrapped, { write });
    if (r.exit_code) throw sqliteErr(r);
    const sets = parseConcatJson(r.stdout);
    const ms = Date.now() - t0;
    if (write) {
      const changed = sets.pop()?.[0]?.changed_rows;
      const last = sets.pop();
      if (Array.isArray(last) && last.length) { const columns = Object.keys(last[0]); return { columns, rows: last.slice(0, limit).map((o) => columns.map((k) => cell(o[k]))), truncated: last.length > limit, affected: changed, ms }; }
      return { columns: [], rows: [], affected: changed, ms };
    }
    const data = sets[sets.length - 1] || [];
    const columns = Object.keys(data[0] || {});
    return { columns, rows: data.slice(0, limit).map((o) => columns.map((k) => cell(o[k]))), truncated: data.length > limit || !!r.truncated, total: data.length, ms };
  },
};
