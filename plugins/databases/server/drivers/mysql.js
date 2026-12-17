// MySQL / MariaDB (mysql2).
import { TIMEOUT_MS, assertReadOnlySql, cell, err } from './common.js';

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
export const mysql = {
  async schema(conn) {
    const c = await mysqlConnect(conn);
    try {
      const db = conn.config.database;
      const [tables] = await c.query(`SELECT TABLE_NAME n, TABLE_TYPE t, TABLE_ROWS r FROM information_schema.TABLES WHERE TABLE_SCHEMA = ${db ? '?' : 'DATABASE()'} ORDER BY TABLE_NAME LIMIT 1000`, db ? [db] : []);
      const [cols] = await c.query(`SELECT TABLE_NAME n, COLUMN_NAME c, COLUMN_TYPE t, COLUMN_KEY k FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ${db ? '?' : 'DATABASE()'} ORDER BY TABLE_NAME, ORDINAL_POSITION LIMIT 20000`, db ? [db] : []);
      let dbs = [];
      if (!db) { const [r] = await c.query('SHOW DATABASES'); dbs = r.map((x) => Object.values(x)[0]); }
      return {
        database: db || null, databases: dbs,
        items: tables.map((x) => ({ name: x.n, type: /view/i.test(x.t) ? 'view' : 'table', count: x.r == null ? null : Number(x.r), columns: cols.filter((y) => y.n === x.n).map((y) => ({ name: y.c, type: y.t, key: y.k || undefined })) })),
      };
    } finally { c.end().catch(() => {}); }
  },
  async query(conn, text, { write = false, limit = 500 } = {}) {
    if (!write) assertReadOnlySql(text, 'mysql');
    const c = await mysqlConnect(conn);
    const t0 = Date.now();
    try {
      await mysqlTimeout(c);
      if (!write) await c.query('START TRANSACTION READ ONLY');
      const [res, fields] = await c.query({ sql: text, timeout: TIMEOUT_MS, rowsAsArray: true });
      if (!write) await c.query('ROLLBACK');
      if (!Array.isArray(res)) return { columns: [], rows: [], affected: res.affectedRows, insertId: res.insertId ? String(res.insertId) : undefined, ms: Date.now() - t0 };
      return { columns: (fields || []).map((f) => f.name), rows: res.slice(0, limit).map((r) => r.map(cell)), truncated: res.length > limit, total: res.length, ms: Date.now() - t0 };
    } finally { c.end().catch(() => {}); }
  },
};
