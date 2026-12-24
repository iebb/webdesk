// MySQL / MariaDB (mysql2).
import { TIMEOUT_MS, assertReadOnlySql, cell, err, limitBytes, tooLarge } from './common.js';

async function mysqlConnect({ config, secrets }) {
  const mysql = (await import('mysql2/promise')).default;
  return mysql.createConnection(mysqlOptions(config, secrets)).catch((e) => {
    if (/caching_sha2_password|RSA public key/.test(e.message)) throw err('This MySQL server signs in with caching_sha2_password, which needs TLS. Turn on “Use TLS” in the connection settings (untick “Verify the server certificate” for a self-signed one).');
    if (e.code === 'ER_ACCESS_DENIED_ERROR') throw err('MySQL refused the user name or password.');
    throw e;
  });
}
function mysqlOptions(config, secrets) {
  return ({
    host: config.host, port: Number(config.port) || 3306, user: config.username, password: secrets.password || undefined, database: config.database || undefined,
    ssl: config.tls ? { rejectUnauthorized: config.verifyTls !== false } : undefined,
    connectTimeout: 10_000, multipleStatements: false, supportBigNumbers: true, bigNumberStrings: true, dateStrings: true, charset: 'utf8mb4',
  });
}
const mysqlTimeout = async (c) => { try { await c.query('SET SESSION MAX_EXECUTION_TIME=' + TIMEOUT_MS); } catch { try { await c.query('SET SESSION max_statement_time=' + TIMEOUT_MS / 1000); } catch {} } };
/** Connect, do the work, and always let go. leave() closes the connection at once, which ends a running query. */
async function using(conn, { write = true } = {}, work) {
  const c = await mysqlConnect(conn); let why = null;
  c.connection.on('error', () => {}); // the server went away: the running query says so
  const leave = () => { c.destroy(); c.connection.stream.destroy(); };
  let fail; const stopped = new Promise((_, no) => { fail = no; }); stopped.catch(() => {});
  const stop = (e) => { why ||= e; leave(); fail(why); };
  const timer = setTimeout(() => stop(err('The database did not answer in time.')), TIMEOUT_MS + 2000);
  if (!write) limitBytes(c.connection.stream, () => stop(tooLarge()));
  try { return await Promise.race([work(c, leave), stopped]); } finally { clearTimeout(timer); c.end().catch(() => {}); }
}
/** Runs text and keeps the first rows: the others go by without filling the memory. Read-only, it stops there. -> { header, fields, rows, more } */
function run(c, text, { write, limit, leave }) {
  return new Promise((resolve, reject) => {
    const q = c.connection.query({ sql: text, rowsAsArray: true }), rows = []; let header = null, fields = null, more = false;
    q.on('fields', (f) => { if (f) { fields = f; rows.length = 0; more = false; } });
    q.on('result', (row) => {
      if (!Array.isArray(row)) header = row;
      else if (rows.length < limit) rows.push(row.map(cell)); else { more = true; if (!write) { leave(); resolve({ fields, rows, more }); } }
    });
    q.on('end', () => resolve({ header, fields, rows, more })); q.on('error', reject);
  });
}
export const mysql = {
  schema: (conn) => using(conn, {}, async (c) => {
    const db = conn.config.database;
    const [tables] = await c.query(`SELECT TABLE_NAME n, TABLE_TYPE t, TABLE_ROWS r FROM information_schema.TABLES WHERE TABLE_SCHEMA = ${db ? '?' : 'DATABASE()'} ORDER BY TABLE_NAME LIMIT 1000`, db ? [db] : []);
    const [cols] = await c.query(`SELECT TABLE_NAME n, COLUMN_NAME c, COLUMN_TYPE t, COLUMN_KEY k FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ${db ? '?' : 'DATABASE()'} ORDER BY TABLE_NAME, ORDINAL_POSITION LIMIT 20000`, db ? [db] : []);
    let dbs = [];
    if (!db) { const [r] = await c.query('SHOW DATABASES'); dbs = r.map((x) => Object.values(x)[0]); }
    return {
      database: db || null, databases: dbs,
      items: tables.map((x) => ({ name: x.n, type: /view/i.test(x.t) ? 'view' : 'table', count: x.r == null ? null : Number(x.r), columns: cols.filter((y) => y.n === x.n).map((y) => ({ name: y.c, type: y.t, key: y.k || undefined })) })),
    };
  }),
  async query(conn, text, { write = false, limit = 500 } = {}) {
    if (!write) assertReadOnlySql(text, 'mysql');
    return using(conn, { write }, async (c, leave) => {
      const t0 = Date.now();
      await mysqlTimeout(c);
      if (!write) await c.query('START TRANSACTION READ ONLY'); // it ends with the connection
      const { header, fields, rows, more } = await run(c, text, { write, limit, leave }), ms = Date.now() - t0;
      if (!fields) return { columns: [], rows: [], affected: header?.affectedRows, insertId: header?.insertId ? String(header.insertId) : undefined, ms };
      return { columns: fields.map((f) => f.name), rows, truncated: more, ms };
    });
  },
};
