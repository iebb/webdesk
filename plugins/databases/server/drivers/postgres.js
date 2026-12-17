// PostgreSQL (pg).
import { TIMEOUT_MS, assertReadOnlySql, cell, err } from './common.js';

async function pgClient({ config, secrets }) {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(1114, (v) => v); // timestamp without time zone: keep as written
  const c = new pg.Client({
    host: config.host, port: Number(config.port) || 5432, user: config.username, password: secrets.password || undefined, database: config.database || 'postgres',
    ssl: config.tls ? { rejectUnauthorized: config.verifyTls !== false } : undefined,
    connectionTimeoutMillis: 10_000, statement_timeout: TIMEOUT_MS, query_timeout: TIMEOUT_MS + 2000, application_name: 'webdesk',
  });
  try { await c.connect(); }
  catch (e) {
    if (e.code === '28P01' || e.code === '28000') throw err('PostgreSQL refused the user name or password.');
    if (/SSL|TLS/i.test(e.message) && !config.tls) throw err('This server requires TLS. Turn on “Use TLS” in the connection settings.');
    throw err(e.message);
  }
  return c;
}
const pgIdent = (n) => '"' + String(n).replace(/"/g, '""') + '"';
export const postgres = {
  async schema(conn) {
    const c = await pgClient(conn);
    try {
      const t = await c.query(`SELECT n.nspname s, c.relname n, c.relkind k, c.reltuples::bigint r FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r','v','m','p','f') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' ORDER BY n.nspname <> 'public', n.nspname, c.relname LIMIT 1000`);
      const cols = await c.query(`SELECT table_schema s, table_name n, column_name c, data_type t FROM information_schema.columns WHERE table_schema NOT IN ('pg_catalog','information_schema') ORDER BY table_schema, table_name, ordinal_position LIMIT 20000`);
      const pk = await c.query(`SELECT kcu.table_schema s, kcu.table_name n, kcu.column_name c FROM information_schema.table_constraints tc JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema WHERE tc.constraint_type = 'PRIMARY KEY'`);
      const isPk = new Set(pk.rows.map((x) => `${x.s}.${x.n}.${x.c}`));
      return {
        database: conn.config.database || 'postgres',
        items: t.rows.map((x) => {
          const name = x.s === 'public' ? x.n : `${x.s}.${x.n}`;
          return { name, type: x.k === 'v' || x.k === 'm' ? 'view' : 'table', count: Number(x.r) >= 0 ? Number(x.r) : null, open: `SELECT * FROM ${x.s === 'public' ? '' : pgIdent(x.s) + '.'}${pgIdent(x.n)} LIMIT 100`,
            columns: cols.rows.filter((y) => y.s === x.s && y.n === x.n).map((y) => ({ name: y.c, type: y.t, key: isPk.has(`${x.s}.${x.n}.${y.c}`) ? 'PRI' : undefined })) };
        }),
      };
    } finally { c.end().catch(() => {}); }
  },
  async query(conn, text, { write = false, limit = 500 } = {}) {
    if (!write) assertReadOnlySql(text, 'postgres');
    const c = await pgClient(conn);
    const t0 = Date.now();
    try {
      if (!write) await c.query('BEGIN TRANSACTION READ ONLY');
      let res = await c.query({ text, rowMode: 'array' });
      if (!write) await c.query('ROLLBACK').catch(() => {});
      if (Array.isArray(res)) res = res[res.length - 1]; // several statements (only with changes allowed)
      if (!res.fields?.length) return { columns: [], rows: [], affected: res.rowCount ?? undefined, ms: Date.now() - t0 };
      return { columns: res.fields.map((f) => f.name), rows: res.rows.slice(0, limit).map((r) => r.map(cell)), truncated: res.rows.length > limit, total: res.rows.length, affected: res.command !== 'SELECT' ? res.rowCount : undefined, ms: Date.now() - t0 };
    } catch (e) {
      throw err(e.code === '25006' ? 'Read-only: this statement changes data. Tick “Allow changes” (if the owner allowed it).' : e.message);
    } finally { c.end().catch(() => {}); }
  },
};
