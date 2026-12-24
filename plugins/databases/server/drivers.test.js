// Database drivers. SQLite always runs (a local shell stands in for SSH). The others run when their database is given:
// WEBDESK_TEST_MYSQL and WEBDESK_TEST_PG (host:port:user:password:db), WEBDESK_TEST_MONGO and WEBDESK_TEST_REDIS (an address).
// CI runs them all (.github/workflows/ci.yml).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { assertReadOnlySql, stripSql } from './drivers/common.js';
import { DRIVERS } from './drivers/index.js';
import { assertReadOnlyMongo } from './drivers/mongo.js';
import { parseConcatJson } from './drivers/sqlite.js';

test('read-only SQL checks see through comments and strings', () => {
  for (const ok of ['SELECT 1', ' -- hi\nselect * from t', 'WITH x AS (SELECT 1) SELECT * FROM x', "SELECT ';DROP TABLE t' AS s", 'show tables', 'EXPLAIN SELECT 1;'])
    assert.doesNotThrow(() => assertReadOnlySql(ok, 'mysql'), ok);
  for (const bad of ['DELETE FROM t', 'select 1; drop table t', '/* select */ update t set a=1', "SELECT * FROM t INTO OUTFILE '/tmp/x'", 'SELECT * FROM t FOR UPDATE', 'PRAGMA x', ''])
    assert.throws(() => assertReadOnlySql(bad, 'mysql'), bad);
  assert.doesNotThrow(() => assertReadOnlySql('PRAGMA table_info(t)', 'sqlite'));
  assert.equal(stripSql("a 'b;c' -- d\n e").includes(';'), false);
  assert.throws(() => assertReadOnlyMongo({ insert: 'u', documents: [] }), /insert/);
  assert.throws(() => assertReadOnlyMongo({ aggregate: 'u', pipeline: [{ $match: {} }, { $out: 'x' }] }), /\$out/);
  assert.throws(() => assertReadOnlyMongo({ explain: { delete: 'u', deletes: [] } }), /delete/);
  assert.doesNotThrow(() => assertReadOnlyMongo({ find: 'u', filter: {} }));
  assert.deepEqual(parseConcatJson('[{"a":"]["}]\n[{"b":2}]'), [[{ a: '][' }], [{ b: 2 }]]);
});

test('each database reads quotes and comments its own way, and nothing can hide in the difference', () => {
  const hidden = {
    postgres: ["SELECT '\\'; COMMIT; DELETE FROM t; --'", 'SELECT 1 # 2; COMMIT; DELETE FROM t', "SELECT $$'$$; COMMIT; DELETE FROM t; --'", "SELECT $a$ $$ ' $a$; DELETE FROM t --'", "/* /* */ SELECT 1 */ COPY t TO PROGRAM 'x'", "-- \rCOPY (\nSELECT 1) TO PROGRAM 'x'", 'SELECT "a\\"; DELETE FROM t; --"'],
    mysql: ["SELECT 1 /*! INTO OUTFILE '/tmp/x' */", "SELECT 1 /*M!100000 INTO OUTFILE '/tmp/x' */", "SELECT 1 --1 INTO OUTFILE '/tmp/x'", "SELECT \"a\\\" INTO OUTFILE '/tmp/x' -- \"", "SELECT 1 INTO/**/OUTFILE '/tmp/x'", '/*! DELETE FROM t */', "SELECT `a\\` INTO DUMPFILE '/tmp/x' -- `"],
    sqlite: ["SELECT '\\'; DELETE FROM t; --'", 'SELECT 1 AS [a\'b]; DELETE FROM t; --\''],
  };
  for (const [db, list] of Object.entries(hidden)) for (const q of list) assert.throws(() => assertReadOnlySql(q, db), { status: 400 }, `${db}: ${q}`);
  const fine = {
    postgres: ["SELECT E'it\\'s; ok'", "SELECT $x$ it's; ok $x$, 'a''b;'", "SELECT a->>'k' FROM t WHERE b @> '{1}' -- it's; ok", 'SELECT 5 # 3', "SELECT '\\', 'x;y'", 'SELECT a[1] FROM t', 'SELECT $1$2', 'select 1 /* a /* b; */ c; */'],
    mysql: ["SELECT 'it\\'s; ok'", 'SELECT "a;b", `c;d`', "SELECT 5--3 # it's; ok", "SELECT * FROM logs WHERE text LIKE '%into outfile%'", 'SELECT /*+ MAX_EXECUTION_TIME(1000) */ 1', "SELECT 1 -- it's; ok"],
    sqlite: ['SELECT [a;b] FROM t', "SELECT '\\', 'x;y'", "WITH x AS (SELECT 1) SELECT * FROM x -- it's; ok"],
  };
  for (const [db, list] of Object.entries(fine)) for (const q of list) assert.doesNotThrow(() => assertReadOnlySql(q, db), `${db}: ${q}`);
});

/** A huge answer: only the rows that are shown are kept, and reading stops there. */
async function bigAnswers(query, { rows, wide }) {
  const at = process.memoryUsage().rss, t = Date.now(), r = await query(rows, { limit: 500 });
  assert.deepEqual([r.rows.length, r.truncated], [500, true]); assert.ok(Date.now() - t < 20_000, `${Date.now() - t} ms`);
  assert.ok(process.memoryUsage().rss - at < 200 << 20, `${(process.memoryUsage().rss - at) >> 20} MB more memory`);
  await assert.rejects(query(wide), /larger than 64 MB/);
}

const hasSqlite = spawnSync('sqlite3', ['-safe', ':memory:', 'select 1'], { encoding: 'utf8' }).status === 0;
test('sqlite: schema, read-only queries, writes, and no dot-commands', { skip: !hasSqlite && 'sqlite3 3.37+ not installed' }, async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wd-sqlite-')), 'app.db');
  spawnSync('sqlite3', [file, "CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT, note TEXT); INSERT INTO users(name, note) VALUES ('ann', 'x'), ('bob', NULL), ('中文', 'a\"b'); CREATE VIEW v AS SELECT name FROM users;"]);
  // Stand-in for webdesk.connection(...).adapter.runCommand: same contract as the SSH plugin.
  const ssh = (cmd, { stdin }) => new Promise((resolve) => {
    const p = spawn('sh', ['-c', cmd]); let out = '', er = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { er += d; });
    p.on('close', (code) => resolve({ exit_code: code, stdout: out, stderr: er })); p.stdin.end(stdin);
  });
  const conn = { config: { path: file }, secrets: {}, ssh };
  const s = await DRIVERS.sqlite.schema(conn);
  assert.deepEqual(s.items.map((x) => [x.name, x.type]), [['users', 'table'], ['v', 'view']]);
  assert.deepEqual(s.items[0].columns.map((c) => c.name), ['id', 'name', 'note']);
  const r = await DRIVERS.sqlite.query(conn, 'SELECT id, name, note FROM users ORDER BY id', { limit: 2 });
  assert.deepEqual(r.columns, ['id', 'name', 'note']); assert.deepEqual(r.rows, [[1, 'ann', 'x'], [2, 'bob', null]]); assert.equal(r.truncated, true);
  await assert.rejects(DRIVERS.sqlite.query(conn, "DELETE FROM users"), /Only reading/);
  await assert.rejects(DRIVERS.sqlite.query(conn, "WITH x AS (SELECT 1) DELETE FROM users"), /readonly|read-only|syntax/i, 'the engine refuses writes too');
  assert.deepEqual((await DRIVERS.sqlite.query(conn, 'SELECT 7 AS n -- a comment at the end')).rows, [[7]]);
  await assert.rejects(DRIVERS.sqlite.query(conn, '.shell echo pwned', { write: true }), /Dot-commands/);
  await assert.rejects(DRIVERS.sqlite.query(conn, "ATTACH DATABASE '/tmp/wd-evil.db' AS e", { write: true }), /prohibited|not authorized|safe/i);
  const w = await DRIVERS.sqlite.query(conn, "UPDATE users SET note = 'y' WHERE name = 'bob'", { write: true });
  assert.equal(w.affected, 1);
  assert.equal((await DRIVERS.sqlite.query(conn, "SELECT note FROM users WHERE name='bob'")).rows[0][0], 'y');
});

const my = process.env.WEBDESK_TEST_MYSQL?.split(':');
test('mysql: schema, rows, read-only enforcement, writes', { skip: !my && 'WEBDESK_TEST_MYSQL not set' }, async () => {
  const conn = { config: { host: my[0], port: my[1], username: my[2], database: my[4], tls: true, verifyTls: false }, secrets: { password: my[3] } };
  await DRIVERS.mysql.query(conn, 'DROP TABLE IF EXISTS orders', { write: true });
  await DRIVERS.mysql.query(conn, 'CREATE TABLE orders (id INT PRIMARY KEY AUTO_INCREMENT, total DECIMAL(10,2), placed DATETIME, data BLOB)', { write: true });
  const ins = await DRIVERS.mysql.query(conn, "INSERT INTO orders (total, placed, data) VALUES (12.50, '2026-12-15 10:00:00', 0x0102), (99.99, NULL, NULL)", { write: true });
  assert.equal(ins.affected, 2);
  const s = await DRIVERS.mysql.schema(conn);
  assert.ok(s.items.some((x) => x.name === 'orders' && x.columns.some((c) => c.name === 'id' && c.key === 'PRI')));
  const r = await DRIVERS.mysql.query(conn, 'SELECT id, total, placed, data FROM orders ORDER BY id');
  assert.deepEqual(r.columns, ['id', 'total', 'placed', 'data']);
  assert.deepEqual(r.rows[0], [1, '12.50', '2026-12-15 10:00:00', '0x0102']);
  await assert.rejects(DRIVERS.mysql.query(conn, 'DROP TABLE orders'), /Only reading/);
  await assert.rejects(DRIVERS.mysql.query(conn, 'WITH x AS (SELECT 1) DELETE FROM orders'), /read only|READ ONLY|syntax|read-only/i, 'read-only transaction refuses it');
  assert.equal((await DRIVERS.mysql.query(conn, 'SELECT COUNT(*) n FROM orders')).rows[0][0], '2'); // BIGINT stays exact as a string
  const ten = `(SELECT 1 n${' UNION ALL SELECT 1'.repeat(9)})`, many = 'FROM ' + [...'abcdefg'].map((x) => `${ten} ${x}`).join(', '); // ten million rows
  await bigAnswers((q, o) => DRIVERS.mysql.query(conn, q, o), { rows: `SELECT repeat('x', 500) ${many} LIMIT 3000000`, wide: `SELECT repeat('x', 5000000) ${many} LIMIT 40` });
  const all = await DRIVERS.mysql.query(conn, `SELECT 1 ${many} LIMIT 2000`, { write: true, limit: 100 }); assert.deepEqual([all.rows.length, all.truncated], [100, true]);
  await assert.rejects(DRIVERS.mysql.query(conn, 'KILL CONNECTION_ID()', { write: true })); // the server hangs up: an error, not a crash
  await DRIVERS.mysql.query(conn, 'DROP TABLE orders', { write: true });
});

const mongoUri = process.env.WEBDESK_TEST_MONGO;
test('mongodb: schema, find/aggregate, read-only allowlist, writes', { skip: !mongoUri && 'WEBDESK_TEST_MONGO not set' }, async () => {
  const conn = { config: { database: 'wdtest' }, secrets: { uri: mongoUri } };
  await DRIVERS.mongodb.query(conn, '{"drop": "users"}', { write: true }).catch(() => {});
  const ins = await DRIVERS.mongodb.query(conn, '{"insert": "users", "documents": [{"name": "ann", "age": 30, "tags": ["a"]}, {"name": "bob", "age": 41, "joined": {"$date": "2026-01-02T00:00:00Z"}}]}', { write: true });
  assert.equal(ins.affected, 2);
  const s = await DRIVERS.mongodb.schema(conn);
  assert.ok(s.items.some((x) => x.name === 'users' && x.count === 2 && x.columns.some((c) => c.name === 'name')));
  const r = await DRIVERS.mongodb.query(conn, '{"find": "users", "filter": {"age": {"$gt": 35}}, "projection": {"_id": 0}}');
  assert.deepEqual(r.columns, ['name', 'age', 'joined']); assert.equal(r.rows[0][0], 'bob'); assert.equal(r.docs[0].joined.$date, '2026-01-02T00:00:00Z');
  const ag = await DRIVERS.mongodb.query(conn, '{"aggregate": "users", "pipeline": [{"$group": {"_id": null, "avg": {"$avg": "$age"}}}]}');
  assert.equal(ag.docs[0].avg, 35.5);
  await assert.rejects(DRIVERS.mongodb.query(conn, '{"delete": "users", "deletes": [{"q": {}, "limit": 0}]}'), /read-only/);
  await assert.rejects(DRIVERS.mongodb.query(conn, 'db.users.find()'), /JSON/);
  const many = await DRIVERS.mongodb.query(conn, '{"find": "users"}', { limit: 1 });
  assert.equal(many.rows.length, 1); assert.equal(many.truncated, true);
  await DRIVERS.mongodb.query(conn, '{"drop": "users"}', { write: true });
});

test('redis command parsing and the read-only allowlist', async () => {
  const { redisTokens, redisCommands } = await import('./drivers/redis.js');
  assert.deepEqual(redisTokens(`SET "a b" 'c d' "x\\"y\\n"`), ['SET', 'a b', 'c d', 'x"y\n']);
  assert.deepEqual(redisTokens('GET ""'), ['GET', '']);
  assert.throws(() => redisTokens('GET "a'), /quote/);
  assert.doesNotThrow(() => redisCommands('GET a\n# note\nHGETALL h\nMEMORY USAGE k', false));
  for (const [cmd, why] of [['SET a 1', /changes data/], ['KEYS *', /SCAN/], ['FLUSHALL', /not available/], ['CONFIG GET *', /not available/], ['EVAL "return 1" 0', /not available/], ['MEMORY PURGE', /read-only/]])
    assert.throws(() => redisCommands(cmd, false), why, cmd);
  assert.throws(() => redisCommands('FLUSHDB', true), /not available/, 'admin commands stay blocked with changes allowed');
  assert.doesNotThrow(() => redisCommands('SET a 1\nEXPIRE a 60', true));
});

const pgUrl = process.env.WEBDESK_TEST_PG?.split(':');
test('postgres: schema, rows, read-only transaction, writes', { skip: !pgUrl && 'WEBDESK_TEST_PG not set' }, async () => {
  const conn = { config: { host: pgUrl[0], port: pgUrl[1], username: pgUrl[2], database: pgUrl[4] }, secrets: { password: pgUrl[3] } };
  await DRIVERS.postgres.query(conn, 'DROP TABLE IF EXISTS items; DROP SCHEMA IF EXISTS app CASCADE', { write: true });
  await DRIVERS.postgres.query(conn, "CREATE TABLE items (id serial PRIMARY KEY, name text, price numeric(8,2), meta jsonb, made timestamp); CREATE SCHEMA app; CREATE TABLE app.logs (id bigint)", { write: true });
  const ins = await DRIVERS.postgres.query(conn, `INSERT INTO items (name, price, meta, made) VALUES ('pen', 1.50, '{"c":"blue"}', '2026-12-15 10:00:00'), ('中文', NULL, NULL, NULL)`, { write: true });
  assert.equal(ins.affected, 2);
  const s = await DRIVERS.postgres.schema(conn);
  const it = s.items.find((x) => x.name === 'items');
  assert.ok(it && it.columns.find((c) => c.name === 'id').key === 'PRI' && it.open.includes('"items"'));
  assert.ok(s.items.some((x) => x.name === 'app.logs' && x.open.includes('"app"."logs"')));
  const r = await DRIVERS.postgres.query(conn, 'SELECT id, name, price, meta, made FROM items ORDER BY id');
  assert.deepEqual(r.rows[0], [1, 'pen', '1.50', '{"c":"blue"}', '2026-12-15 10:00:00']);
  assert.equal(r.rows[1][1], '中文');
  await assert.rejects(DRIVERS.postgres.query(conn, 'DELETE FROM items'), /Only reading/);
  await assert.rejects(DRIVERS.postgres.query(conn, 'WITH d AS (DELETE FROM items RETURNING *) SELECT * FROM d'), /Read-only/, 'the read-only transaction refuses it');
  assert.equal((await DRIVERS.postgres.query(conn, 'SELECT count(*) FROM items')).rows[0][0], '2');
  // What that check would miss, such as a very long quote mark, the database refuses: one statement only, in a read-only transaction.
  const mark = `$${'a'.repeat(90)}$`, sly = `SELECT ${mark}'${mark}; COMMIT; DELETE FROM items; --'`; assert.doesNotThrow(() => assertReadOnlySql(sly, 'postgres'));
  await assert.rejects(DRIVERS.postgres.query(conn, sly), /one statement at a time/);
  await assert.rejects(DRIVERS.postgres.query(conn, "SELECT set_config('transaction_read_only', 'off', false)"), /read-write mode/);
  await bigAnswers((q, o) => DRIVERS.postgres.query(conn, q, o), { rows: "SELECT repeat('x', 500) FROM generate_series(1, 3000000)", wide: "SELECT repeat('x', 100000000)" });
  const all = await DRIVERS.postgres.query(conn, 'SELECT 0; SELECT generate_series(1, 2000)', { write: true, limit: 100 }); assert.deepEqual([all.rows.length, all.rows[0][0], all.truncated], [100, 1, true]);
  assert.deepEqual((await DRIVERS.postgres.query(conn, 'SELECT 1; UPDATE items SET price = 2', { write: true })).affected, 2);
  await assert.rejects(DRIVERS.postgres.query(conn, 'SELECT pg_terminate_backend(pg_backend_pid())')); // the server hangs up: an error, not a crash
  assert.equal((await DRIVERS.postgres.query(conn, 'SELECT count(*) FROM items')).rows[0][0], '2');
  await assert.rejects(DRIVERS.postgres.query({ ...conn, secrets: { password: 'wrong' } }, 'SELECT 1'), /refused/);
  await DRIVERS.postgres.query(conn, 'DROP TABLE items; DROP SCHEMA app CASCADE', { write: true });
});

const redisUrl = process.env.WEBDESK_TEST_REDIS;
test('redis: keys, typed reads, read-only, writes', { skip: !redisUrl && 'WEBDESK_TEST_REDIS not set' }, async () => {
  const conn = { config: { db: 0 }, secrets: { url: redisUrl } };
  await DRIVERS.redis.query(conn, 'DEL wd:s wd:h wd:z wd:l\nSET wd:s "hello world"\nHSET wd:h a 1 b 2\nZADD wd:z 1 x 2 y\nRPUSH wd:l p q r', { write: true });
  const s = await DRIVERS.redis.schema(conn);
  const byName = Object.fromEntries(s.items.map((x) => [x.name, x]));
  assert.equal(byName['wd:h'].type, 'hash'); assert.equal(byName['wd:h'].open, 'HGETALL wd:h'); assert.equal(byName['wd:z'].open, 'ZRANGE wd:z 0 99 WITHSCORES');
  assert.deepEqual((await DRIVERS.redis.query(conn, 'GET wd:s')).rows, [['hello world']]);
  const h = await DRIVERS.redis.query(conn, 'HGETALL wd:h'); assert.deepEqual(h.columns, ['field', 'value']); assert.deepEqual(h.rows, [['a', '1'], ['b', '2']]);
  assert.deepEqual((await DRIVERS.redis.query(conn, 'ZRANGE wd:z 0 -1 WITHSCORES')).rows, [['x', '1'], ['y', '2']]);
  assert.deepEqual((await DRIVERS.redis.query(conn, 'LRANGE wd:l 0 -1', { limit: 2 })).rows, [[1, 'p'], [2, 'q']]);
  const sc = await DRIVERS.redis.query(conn, 'SCAN 0 MATCH wd:* COUNT 100'); assert.equal(sc.columns[0], 'key'); assert.ok(sc.rows.length >= 1);
  const multi = await DRIVERS.redis.query(conn, 'GET wd:s\nTTL wd:s'); assert.deepEqual(multi.columns, ['command', 'result']); assert.equal(multi.rows[1][1], -1);
  await assert.rejects(DRIVERS.redis.query(conn, 'DEL wd:s'), /changes data/);
  await assert.rejects(DRIVERS.redis.query({ ...conn, secrets: { url: redisUrl.replace(/:[^:@]*@/, ':wrong@') } }, 'PING'), /refused/);
  await DRIVERS.redis.query(conn, 'SETRANGE wd:big 5000000 x', { write: true });
  await assert.rejects(DRIVERS.redis.query(conn, 'MGET' + ' wd:big'.repeat(20)), /larger than 64 MB/); await DRIVERS.redis.query(conn, 'DEL wd:big', { write: true });
  const d = await DRIVERS.redis.query(conn, 'DEL wd:s wd:h wd:z wd:l', { write: true }); assert.equal(d.affected, 4);
});
