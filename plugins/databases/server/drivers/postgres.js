// PostgreSQL (pg).
import { TIMEOUT_MS, assertReadOnlySql, cell, err, limitBytes, tooLarge } from './common.js';

async function pgClient({ config, secrets }) {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(1114, (v) => v); // timestamp without time zone: keep as written
  const c = new pg.Client({
    host: config.host, port: Number(config.port) || 5432, user: config.username, password: secrets.password || undefined, database: config.database || 'postgres',
    ssl: config.tls ? { rejectUnauthorized: config.verifyTls !== false } : undefined,
    connectionTimeoutMillis: 10_000, statement_timeout: TIMEOUT_MS, application_name: 'webdesk',
  });
  c.on('error', () => {}); // the server went away: the running query says so
  try { await c.connect(); }
  catch (e) {
    if (e.code === '28P01' || e.code === '28000') throw err('PostgreSQL refused the user name or password.');
    if (/SSL|TLS/i.test(e.message) && !config.tls) throw err('This server requires TLS. Turn on “Use TLS” in the connection settings.');
    throw err(e.message);
  }
  return c;
}
/** Connect, do the work, and always let go: after an error or a full page the connection just closes, which ends the query. */
async function using(conn, { write = true } = {}, work) {
  const c = await pgClient(conn); let why = null;
  const stop = (e) => { why ||= e; c.connection.stream.destroy(); };
  const timer = setTimeout(() => stop(err('The database did not answer in time.')), TIMEOUT_MS + 2000);
  if (!write) limitBytes(c.connection.stream, () => stop(tooLarge()));
  try { return await work(c); } catch (e) { throw why || e; } finally { clearTimeout(timer); c.end().catch(() => {}); }
}
/**
 * Runs text and keeps the first rows: the others go by without filling the memory. Read-only, it stops there. It is also
 * sent as a prepared statement then, which PostgreSQL only takes as a single one: a second one could end the read-only
 * transaction and change data. -> { result (of the last statement), rows, more }
 */
async function run(c, text, { write, limit }) {
  const { default: pg } = await import('pg');
  return new Promise((resolve, reject) => {
    const q = new pg.Query({ text, rowMode: 'array', ...(write ? {} : { queryMode: 'extended' }) });
    let of = null, rows = [], more = false;
    q.on('row', (row, result) => {
      if (result !== of) { of = result; rows = []; more = false; }
      if (rows.length < limit) rows.push(row.map(cell)); else { more = true; if (!write) resolve({ result, rows, more }); }
    });
    q.on('end', (r) => { const result = Array.isArray(r) ? r[r.length - 1] : r; resolve(result === of ? { result, rows, more } : { result, rows: [], more: false }); });
    q.on('error', reject);
    c.query(q);
  });
}
const pgIdent = (n) => '"' + String(n).replace(/"/g, '""') + '"';
export const postgres = {
  schema: (conn) => using(conn, {}, async (c) => {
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
  }),
  async query(conn, text, { write = false, limit = 500 } = {}) {
    if (!write) assertReadOnlySql(text, 'postgres');
    return using(conn, { write }, async (c) => {
      const t0 = Date.now();
      if (!write) await c.query('BEGIN TRANSACTION READ ONLY'); // it ends with the connection
      const { result, rows, more } = await run(c, text, { write, limit }), ms = Date.now() - t0;
      if (!result.fields?.length) return { columns: [], rows: [], affected: result.rowCount ?? undefined, ms };
      return { columns: result.fields.map((f) => f.name), rows, truncated: more, affected: write && result.command !== 'SELECT' ? result.rowCount : undefined, ms };
    }).catch((e) => {
      throw err(e.code === '25006' ? 'Read-only: this statement changes data. Tick “Allow changes” (if the owner allowed it).'
        : e.code === '42601' && /multiple commands/.test(e.message) ? 'Run one statement at a time in read-only mode.' : e.message, e.status);
    });
  },
};
