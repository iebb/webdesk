// MongoDB (official driver).
import { TIMEOUT_MS, cell, err } from './common.js';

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
