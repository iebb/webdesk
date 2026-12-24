// Redis (ioredis).
import { TIMEOUT_MS, cell, err, limitBytes, tooLarge } from './common.js';

// One command per line, written like redis-cli: GET user:1, HGETALL session:abc, SCAN 0 MATCH user:* COUNT 100.
// Redis has no read-only mode of its own, so the read path uses an allowlist of reading commands (and a
// read-only ACL user is still the best protection). Admin and blocking commands are never allowed.
const REDIS_READ = new Set(['get', 'mget', 'getrange', 'strlen', 'exists', 'type', 'ttl', 'pttl', 'expiretime', 'hget', 'hmget', 'hgetall', 'hkeys', 'hvals', 'hlen', 'hexists', 'hstrlen', 'hscan', 'hrandfield',
  'lrange', 'llen', 'lindex', 'lpos', 'smembers', 'scard', 'sismember', 'smismember', 'sscan', 'srandmember', 'sinter', 'sunion', 'sdiff', 'zrange', 'zrevrange', 'zrangebyscore', 'zrevrangebyscore', 'zrangebylex',
  'zcard', 'zcount', 'zscore', 'zmscore', 'zrank', 'zrevrank', 'zscan', 'xrange', 'xrevrange', 'xlen', 'xinfo', 'scan', 'dbsize', 'info', 'ping', 'time', 'memory', 'object', 'pfcount', 'bitcount', 'getbit',
  'geopos', 'geodist', 'geosearch', 'json.get', 'json.type', 'json.objlen', 'json.arrlen', 'echo', 'lastsave', 'randomkey', 'touch']);
const REDIS_NEVER = new Set(['flushall', 'flushdb', 'config', 'shutdown', 'debug', 'module', 'replicaof', 'slaveof', 'acl', 'monitor', 'subscribe', 'psubscribe', 'ssubscribe', 'sync', 'psync', 'failover',
  'cluster', 'client', 'save', 'bgsave', 'bgrewriteaof', 'migrate', 'keys', 'eval', 'evalsha', 'eval_ro', 'evalsha_ro', 'script', 'function', 'fcall', 'fcall_ro', 'blpop', 'brpop', 'blmove', 'bzpopmin', 'bzpopmax', 'xread', 'xreadgroup', 'wait', 'select', 'swapdb', 'multi', 'exec', 'quit', 'reset', 'hello', 'auth']);
/** redis-cli style tokens: spaces separate, "double" and 'single' quotes group, \n \" \\ escapes in double quotes. */
export function redisTokens(line) {
  const out = []; let cur = '', q = null, has = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === q) { q = null; continue; }
      if (q === '"' && ch === '\\' && i + 1 < line.length) { const n = line[++i]; cur += n === 'n' ? '\n' : n === 't' ? '\t' : n === 'r' ? '\r' : n; continue; }
      cur += ch; continue;
    }
    if (ch === '"' || ch === "'") { q = ch; has = true; continue; }
    if (/\s/.test(ch)) { if (has || cur) out.push(cur); cur = ''; has = false; continue; }
    cur += ch; has = true;
  }
  if (q) throw err('A quote is not closed.');
  if (has || cur) out.push(cur);
  return out;
}
export function redisCommands(text, write) {
  const cmds = String(text).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map(redisTokens).filter((t) => t.length);
  if (!cmds.length) throw err('The command is empty.');
  if (cmds.length > 50) throw err('At most 50 commands at once.');
  for (const [c, ...a] of cmds) {
    const name = c.toLowerCase();
    if (REDIS_NEVER.has(name)) throw err(name === 'keys' ? 'KEYS blocks the server on big databases; use SCAN 0 MATCH pattern COUNT 100.' : `${c.toUpperCase()} is not available from webdesk.`);
    if (!write && !REDIS_READ.has(name)) throw err(`${c.toUpperCase()} changes data or is not allowed without “Allow changes”.`);
    if (!write && (name === 'memory' || name === 'object' || name === 'xinfo') && !/^(usage|encoding|freq|idletime|refcount|stream|groups|consumers|stats|doctor)$/i.test(a[0] || '')) throw err(`${c.toUpperCase()} ${a[0] || ''} is not allowed in read-only mode.`);
  }
  return cmds;
}
async function redisClient({ config, secrets }) {
  const { default: Redis } = await import('ioredis');
  const url = String(secrets.url || '').trim();
  if (!/^rediss?:\/\//.test(url)) throw err('Set a redis:// or rediss:// URL.');
  const c = new Redis(url, { lazyConnect: true, connectTimeout: 10_000, commandTimeout: TIMEOUT_MS, maxRetriesPerRequest: 0, enableOfflineQueue: false, retryStrategy: () => null, connectionName: 'webdesk',
    ...(config.db !== undefined && config.db !== '' ? { db: Number(config.db) || 0 } : {}), ...(url.startsWith('rediss:') && config.verifyTls === false ? { tls: { rejectUnauthorized: false } } : {}) });
  c.on('error', () => {});
  try { await c.connect(); } catch (e) { c.disconnect(); throw err(/WRONGPASS|NOAUTH|Connection is closed/.test(e.message) ? 'Redis refused the connection: check the user name, password and address.' : e.message); }
  limitBytes(c.stream, () => { c.tooLarge = true; c.disconnect(); });
  return c;
}
const PAIRS = new Set(['hgetall', 'config']);
function redisShape(name, args, v) {
  if (v === null || v === undefined) return { columns: ['result'], rows: [[null]] };
  if (!Array.isArray(v)) return { columns: ['result'], rows: [[cell(Buffer.isBuffer(v) ? v.toString() : v)]] };
  if (PAIRS.has(name) || (name.startsWith('z') && args.some((a) => /^withscores$/i.test(a)))) {
    const rows = []; for (let i = 0; i + 1 < v.length; i += 2) rows.push([cell(v[i]), cell(v[i + 1])]);
    return { columns: name === 'hgetall' ? ['field', 'value'] : ['member', 'score'], rows };
  }
  if (/scan$/.test(name) && Array.isArray(v[1])) return { columns: [name === 'scan' ? 'key' : 'item'], rows: v[1].map((x) => [cell(x)]), next: String(v[0]) };
  return { columns: ['#', 'value'], rows: v.map((x, i) => [i + 1, cell(x)]) };
}
export const redis = {
  async schema(conn) {
    const c = await redisClient(conn);
    try {
      const keys = []; let cursor = '0', loops = 0;
      do { const [next, batch] = await c.scan(cursor, 'COUNT', 200); cursor = next; keys.push(...batch); } while (cursor !== '0' && keys.length < 500 && ++loops < 50);
      const names = [...new Set(keys)].slice(0, 500).sort();
      const p = c.pipeline(); for (const k of names) p.type(k);
      const types = (await p.exec()).map(([, t]) => t);
      const open = { string: (k) => `GET ${k}`, hash: (k) => `HGETALL ${k}`, list: (k) => `LRANGE ${k} 0 99`, set: (k) => `SSCAN ${k} 0 COUNT 100`, zset: (k) => `ZRANGE ${k} 0 99 WITHSCORES`, stream: (k) => `XREVRANGE ${k} + - COUNT 100` };
      const q = (k) => (/[\s"']/.test(k) ? JSON.stringify(k) : k);
      return { database: `db ${conn.config.db || 0} · ${await c.dbsize()} keys`, items: names.map((k, i) => ({ name: k, type: types[i], open: (open[types[i]] || ((x) => `TYPE ${x}`))(q(k)) })) };
    } finally { c.disconnect(); }
  },
  async query(conn, text, { write = false, limit = 500 } = {}) {
    const cmds = redisCommands(text, write);
    const c = await redisClient(conn);
    const t0 = Date.now();
    try {
      if (cmds.length === 1) {
        const [cmd, ...args] = cmds[0];
        const v = await c.call(cmd, ...args).catch((e) => { throw c.tooLarge ? tooLarge() : err(e.message); });
        const r = redisShape(cmd.toLowerCase(), args, v);
        return { ...r, rows: r.rows.slice(0, limit), truncated: r.rows.length > limit, affected: typeof v === 'number' && !REDIS_READ.has(cmd.toLowerCase()) ? v : undefined, ms: Date.now() - t0 };
      }
      const rows = [];
      for (const [cmd, ...args] of cmds) {
        try { rows.push([[cmd, ...args].join(' ').slice(0, 200), cell(await c.call(cmd, ...args))]); }
        catch (e) { if (c.tooLarge) throw tooLarge(); rows.push([[cmd, ...args].join(' ').slice(0, 200), 'ERR ' + e.message]); }
      }
      return { columns: ['command', 'result'], rows, ms: Date.now() - t0 };
    } finally { c.disconnect(); }
  },
};
