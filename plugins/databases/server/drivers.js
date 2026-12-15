// Database drivers: MySQL/MariaDB (mysql2), MongoDB (official driver) and SQLite (the sqlite3 CLI on
// an SSH host). Each driver has:
//   schema(conn)                       -> { items: [{ name, type, columns?: [{ name, type }], count? }] }
//   query(conn, text, { write, limit }) -> { columns, rows, docs?, affected?, truncated, ms }
// `conn` = { config, secrets, ssh?(cmd, opts) }. Read-only is enforced by the database where it can be
// (read-only transaction, sqlite3 -readonly, a command allowlist for MongoDB), not only by parsing.
const MAX_CELL = 4000;
const TIMEOUT_MS = 30_000;
const err = (message, status = 400) => Object.assign(new Error(message), { status });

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

// ---------------- MySQL / MariaDB ----------------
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

// ---------------- MongoDB ----------------
// Queries are MongoDB database commands as JSON (Extended JSON: {"$oid": …}, {"$date": …}), e.g.
//   {"find": "users", "filter": {"active": true}, "limit": 20}
//   {"aggregate": "orders", "pipeline": [{"$group": {"_id": "$status", "n": {"$sum": 1}}}]}
const MONGO_READ = new Set(['find', 'aggregate', 'count', 'countDocuments', 'distinct', 'listCollections', 'listIndexes', 'collStats', 'dbStats', 'explain', 'ping', 'buildInfo', 'hello', 'isMaster']);
const MONGO_WRITE_STAGE = /^\$(out|merge)$/;
export function assertReadOnlyMongo(cmd) {
  const name = Object.keys(cmd)[0];
  if (!MONGO_READ.has(name)) throw err(`“${name}” changes data or is not allowed in read-only mode. Read commands: ${[...MONGO_READ].join(', ')}.`);
  if (name === 'aggregate' && (cmd.pipeline || []).some((st) => Object.keys(st || {}).some((k) => MONGO_WRITE_STAGE.test(k)))) throw err('$out and $merge write data; not allowed in read-only mode.');
  if (name === 'explain') assertReadOnlyMongo(cmd.explain || {});
}
async function mongoClient({ config, secrets }) {
  const { MongoClient } = await import('mongodb');
  const uri = String(secrets.uri || '').trim();
  if (!/^mongodb(\+srv)?:\/\//.test(uri)) throw err('Set a mongodb:// or mongodb+srv:// connection string.');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000, connectTimeoutMS: 10_000, appName: 'webdesk' });
  await client.connect();
  const name = config.database || client.options?.dbName;
  if (!name) { await client.close(); throw err('Set the database name (or put it in the connection string).'); }
  return { client, db: client.db(name) };
}
const flatten = (docs, limit) => {
  const cols = [];
  for (const d of docs.slice(0, 200)) for (const k of Object.keys(d || {})) if (!cols.includes(k) && cols.length < 60) cols.push(k);
  return { columns: cols, rows: docs.slice(0, limit).map((d) => cols.map((k) => cell(d?.[k]))) };
};
export const mongo = {
  async schema(conn) {
    const { client, db } = await mongoClient(conn);
    try {
      const list = (await db.listCollections({}, { nameOnly: false }).toArray()).slice(0, 500);
      const items = [];
      for (const c of list) {
        const one = c.type === 'view' ? null : await db.collection(c.name).findOne({}, { maxTimeMS: 5000 }).catch(() => null);
        const count = c.type === 'view' ? null : await db.collection(c.name).estimatedDocumentCount({ maxTimeMS: 5000 }).catch(() => null);
        items.push({ name: c.name, type: c.type === 'view' ? 'view' : 'collection', count, columns: Object.keys(one || {}).slice(0, 60).map((k) => ({ name: k, type: one[k]?._bsontype || (Array.isArray(one[k]) ? 'array' : typeof one[k]) })) });
      }
      return { database: db.databaseName, items: items.sort((a, b) => a.name.localeCompare(b.name)) };
    } finally { client.close().catch(() => {}); }
  },
  async query(conn, text, { write = false, limit = 500 } = {}) {
    const { BSON: { EJSON } } = await import('mongodb');
    let cmd;
    try { cmd = EJSON.parse(String(text)); } catch (e) { throw err('Write the command as JSON, e.g. {"find": "users", "filter": {}, "limit": 20}. ' + e.message); }
    if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd) || !Object.keys(cmd).length) throw err('The command must be a JSON object such as {"find": "users"}.');
    if (!write) assertReadOnlyMongo(cmd);
    const name = Object.keys(cmd)[0];
    // Ask for one more than we show, so we know whether there is more.
    let want = limit;
    if (name === 'find') { want = Math.min(Number(cmd.limit) || limit, limit); cmd.limit = want + 1; cmd.batchSize = want + 1; }
    if (name === 'aggregate') cmd.cursor = { batchSize: limit + 1 };
    if (['find', 'aggregate', 'count', 'distinct'].includes(name) && cmd.maxTimeMS == null) cmd.maxTimeMS = TIMEOUT_MS;
    const { client, db } = await mongoClient(conn);
    const t0 = Date.now();
    try {
      const res = await db.command(cmd);
      const ms = Date.now() - t0;
      if (res.cursor) {
        if (res.cursor.id && String(res.cursor.id) !== '0') db.command({ killCursors: cmd[name], cursors: [res.cursor.id] }).catch(() => {});
        const docs = res.cursor.firstBatch || [];
        return { ...flatten(docs, want), docs: docs.slice(0, want).map((d) => EJSON.serialize(d, { relaxed: true })), truncated: docs.length > want, ms };
      }
      if (name === 'distinct' && Array.isArray(res.values)) return { columns: ['value'], rows: res.values.slice(0, limit).map((v) => [cell(v)]), truncated: res.values.length > limit, ms };
      const out = EJSON.serialize(res, { relaxed: true });
      return { columns: ['result'], rows: [[JSON.stringify(out)]], docs: [out], affected: res.n ?? res.nModified, ms };
    } finally { client.close().catch(() => {}); }
  },
};

// ---------------- SQLite (sqlite3 CLI on an SSH host) ----------------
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
    const wrapped = /^\s*(select|with|values)\b/i.test(stripSql(body)) ? `SELECT * FROM (${body}) LIMIT ${limit + 1};` : body + ';';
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

export const DRIVERS = { mysql, mongodb: mongo, sqlite };
