// Databases plugin: MySQL/MariaDB, PostgreSQL, MongoDB, Redis and SQLite connections, each with a query console (a schema
// browser, an editor and a results table) and agent tools.
//
// Read-only by default, everywhere:
//   * a connection only accepts changes when its owner ticked "Allow changes", and then only from people
//     with owner or manage access (people it is shared with for "use" can read);
//   * agents get <kind>_schema and <kind>_query (perm "read", always read-only) and <kind>_execute
//     (perm "exec", so the assistant asks before running it; refused unless changes are allowed).
// SQLite files live on an SSH host and are opened there with the sqlite3 CLI in safe mode, through one of
// the owner's SSH connections (webdesk.connection): the file never comes to the gateway.
import { DRIVERS } from './drivers/index.js';
import { looksLikeWrite } from './drivers/common.js';
import { reachable } from '#server/services/probe.js';

// Line icons on a 24×24 grid (stroke, currentColor): a cylinder plus a small mark per engine.
const ICONS = {
  "mysql": "M2.5 6c0-1.66 2.69-3 6-3s6 1.34 6 3-2.69 3-6 3-6-1.34-6-3zM2.5 6v11.5c0 1.66 2.69 3 6 3M14.5 6v4.5M2.5 11.75c0 1.66 2.69 3 6 3M12 21.5c3.6-.6 5.9-3.3 6.6-7.8.9 2 2 3.4 3.4 4.3-1.6.2-2.7.9-3.4 2.1",
  "postgres": "M2.5 6c0-1.66 2.69-3 6-3s6 1.34 6 3-2.69 3-6 3-6-1.34-6-3zM2.5 6v11.5c0 1.66 2.69 3 6 3M14.5 6v4.5M2.5 11.75c0 1.66 2.69 3 6 3M14.5 13h3.5a3.5 3.5 0 0 1 3.5 3.5v.5a2 2 0 0 1-2 2M16.5 13v6.5a2 2 0 0 1-2 2M19 16h.01",
  "mongodb": "M2.5 6c0-1.66 2.69-3 6-3s6 1.34 6 3-2.69 3-6 3-6-1.34-6-3zM2.5 6v11.5c0 1.66 2.69 3 6 3M14.5 6v4.5M2.5 11.75c0 1.66 2.69 3 6 3M18 11.5c2.8 2.8 2.8 6.7 0 10-2.8-3.3-2.8-7.2 0-10zM18 14.5v7.5",
  "redis": "M2.5 6c0-1.66 2.69-3 6-3s6 1.34 6 3-2.69 3-6 3-6-1.34-6-3zM2.5 6v11.5c0 1.66 2.69 3 6 3M14.5 6v4.5M2.5 11.75c0 1.66 2.69 3 6 3M12 14.5l4.75-2.25 4.75 2.25-4.75 2.25zM12 18l4.75 2.25L21.5 18",
  "sqlite": "M2.5 6c0-1.66 2.69-3 6-3s6 1.34 6 3-2.69 3-6 3-6-1.34-6-3zM2.5 6v11.5c0 1.66 2.69 3 6 3M14.5 6v4.5M2.5 11.75c0 1.66 2.69 3 6 3M21.5 12c-4.8.4-8 3.9-8.3 9.5M13.2 21.5l5.3-6.3M16 18h3.5"
};
const KINDS = {
  mysql: { label: 'MySQL / MariaDB', shortLabel: 'MySQL', monogram: 'SQL', tool: 'mysql', lang: 'sql' },
  postgres: { label: 'PostgreSQL', monogram: 'PG', tool: 'pg', lang: 'sql' },
  mongodb: { label: 'MongoDB', monogram: 'MDB', tool: 'mongo', lang: 'json' },
  redis: { label: 'Redis', monogram: 'RDS', tool: 'redis', lang: 'redis' },
  sqlite: { label: 'SQLite (file on an SSH host)', shortLabel: 'SQLite', monogram: 'LITE', tool: 'sqlite', lang: 'sql' },
};
const writesNote = { key: 'allowWrites', label: 'Allow changes (INSERT, UPDATE, DDL; for owners and managers only)', type: 'checkbox', default: false };
const FIELDS = {
  mysql: [
    { key: 'host', label: 'Host', type: 'text', required: true },
    { key: 'port', label: 'Port', type: 'number', default: 3306 },
    { key: 'username', label: 'User (a read-only user is best)', type: 'text', required: true },
    { key: 'password', label: 'Password', type: 'password', secret: true },
    { key: 'database', label: 'Database (blank = all you can see)', type: 'text' },
    { key: 'tls', label: 'Use TLS', type: 'checkbox', default: false },
    { key: 'verifyTls', label: 'Verify the server certificate', type: 'checkbox', default: true },
    writesNote,
  ],
  postgres: [
    { key: 'host', label: 'Host', type: 'text', required: true },
    { key: 'port', label: 'Port', type: 'number', default: 5432 },
    { key: 'username', label: 'User (a read-only role is best)', type: 'text', required: true },
    { key: 'password', label: 'Password', type: 'password', secret: true },
    { key: 'database', label: 'Database', type: 'text', default: 'postgres' },
    { key: 'tls', label: 'Use TLS', type: 'checkbox', default: false },
    { key: 'verifyTls', label: 'Verify the server certificate', type: 'checkbox', default: true },
    writesNote,
  ],
  redis: [
    { key: 'url', label: 'URL (redis://user:password@host:6379 or rediss:// for TLS)', type: 'password', secret: true, required: true },
    { key: 'db', label: 'Database number', type: 'number', default: 0 },
    { key: 'verifyTls', label: 'Verify the TLS certificate (rediss://)', type: 'checkbox', default: true },
    { ...writesNote, label: 'Allow changes (SET, DEL, HSET, EXPIRE …; for owners and managers only). Admin commands are never allowed.' },
  ],
  mongodb: [
    { key: 'uri', label: 'Connection string (mongodb:// or mongodb+srv://, with user and password)', type: 'password', secret: true, required: true },
    { key: 'database', label: 'Database (blank = the one in the connection string)', type: 'text' },
    writesNote,
  ],
  sqlite: [
    { key: 'sshConnection', label: 'SSH connection where the file is', type: 'connection', kind: 'ssh', need: 'manage', required: true },
    { key: 'path', label: 'Database file (absolute path)', type: 'text', required: true },
    writesNote,
  ],
};
const err = (message, status = 400) => Object.assign(new Error(message), { status });

export default function setup(webdesk) {
  const conn = (ctx) => {
    const c = { config: ctx.upstream.config, secrets: ctx.secrets };
    if (ctx.upstream.kind === 'sqlite') {
      c.ssh = (cmd, opts) => {
        // The owner's SSH connection, as the owner: sharing the SQLite connection does not share the host.
        const { ctx: sctx, adapter } = webdesk.connection(ctx.owner, ctx.upstream.config.sshConnection, { kind: 'ssh', need: 'manage' });
        return adapter.runCommand(sctx, cmd, opts);
      };
    }
    return c;
  };
  const canWrite = (ctx) => !!ctx.upstream.config.allowWrites && ['owner', 'manage'].includes(ctx.access);
  const run = async (ctx, text, { write, limit }) => {
    if (write && !canWrite(ctx)) throw err(ctx.upstream.config.allowWrites ? 'Only the owner or a manager can change data on this connection.' : 'This connection is read-only. Its owner can allow changes in its settings.', 403);
    const t = String(text || '');
    if (!t.trim()) throw err('The query is empty.');
    if (t.length > 200_000) throw err('The query is too long.');
    return DRIVERS[ctx.upstream.kind].query(conn(ctx), t, { write: !!write, limit });
  };

  for (const [kind, k] of Object.entries(KINDS)) {
    const p = k.tool;
    webdesk.protocol({
      kind, label: k.label, category: 'database', monogram: k.monogram, shortLabel: k.shortLabel, single: true, probes: ['mysql', 'postgres', 'redis'].includes(kind), order: 50 + Object.keys(KINDS).indexOf(kind), icon: ICONS[kind],
      description: kind === 'sqlite' ? 'Query a SQLite file on one of your SSH hosts.' : kind === 'redis' ? 'Browse keys and run Redis commands; let agents read them.' : `Browse and query ${k.label} databases; let agents read them.`,
      actions: { query: { viewer: 'console.js', label: 'Query', icon: 'code' } },
      fields: FIELDS[kind],
      sharedActions: ['schema', 'query'],
      async validate({ config, owner, previous = {} }) {
        if (kind === 'sqlite' && config.sshConnection !== undefined && config.sshConnection !== previous.sshConnection) {
          const { ctx } = webdesk.connection(owner, String(config.sshConnection).trim(), { kind: 'ssh', need: 'manage' });
          config.sshConnection = ctx.upstream.id; // keep the id: renaming the SSH connection doesn't break it
        }
        if (kind === 'sqlite' && config.path !== undefined && !String(config.path).startsWith('/')) throw err('The database file needs an absolute path.');
        return { config };
      },
      async listDevices(ctx) {
        const c = ctx.upstream.config;
        if (kind === 'mysql' || kind === 'postgres') return [{ id: 'db', name: `${c.username || ''}@${c.host}${c.database ? '/' + c.database : ''}`, platform: k.label, online: c.host ? await reachable(c.host, Number(c.port) || (kind === 'mysql' ? 3306 : 5432)) : false, probed: true }];
        if (kind === 'redis') { let u = null; try { u = new URL(ctx.secrets.uri || ctx.secrets.url || ''); } catch {} return [{ id: 'db', name: u ? `${u.hostname}:${u.port || 6379}/${c.db || 0}` : 'Redis', platform: 'Redis', online: u ? await reachable(u.hostname, Number(u.port) || 6379) : undefined, probed: !!u }]; }
        if (kind === 'sqlite') return [{ id: 'db', name: String(c.path || '').split('/').pop() || 'SQLite', platform: 'SQLite', online: undefined }];
        let host = null; try { host = new URL(ctx.secrets.uri || '').hostname; } catch {}
        return [{ id: 'db', name: c.database || host || 'MongoDB', platform: 'MongoDB', online: undefined }];
      },
      async viewerConfig(ctx) {
        return { csrf: ctx.session.csrf, kind, lang: k.lang, canWrite: canWrite(ctx), allowWrites: !!ctx.upstream.config.allowWrites, publicMode: ctx.session.publicMode };
      },
      // Console API: /api/upstreams/<id>/x/schema and /x/query (CSRF-protected; 'use' shares may read).
      async action(ctx, name, body = {}) {
        if (name === 'schema') return DRIVERS[kind].schema(conn(ctx));
        if (name === 'query') {
          const out = await run(ctx, body.query, { write: !!body.write, limit: Math.min(5000, Math.max(1, Number(body.limit) || 500)) });
          ctx.log(`${body.write ? 'change' : 'query'} by ${ctx.session.user}: ${out.rows?.length ?? 0} row(s)${out.affected != null ? `, ${out.affected} affected` : ''}`);
          return out;
        }
        throw err('Unknown action', 404);
      },
      tools: [
        { name: `${p}_schema`, perm: 'read', description: `List the ${kind === 'mongodb' ? 'collections (with sample fields and document counts)' : kind === 'redis' ? 'keys (up to 500, via SCAN) with their types' : 'tables and views with their columns'} of a ${k.label} connection.`,
          inputSchema: { properties: {} },
          async handler(ctx, a, call) { call.detail = 'schema'; return DRIVERS[kind].schema(conn(ctx)); } },
        { name: `${p}_query`, perm: 'read',
          description: kind === 'redis'
            ? 'Run read-only Redis commands, one per line, written like redis-cli: GET k, MGET a b, HGETALL h, LRANGE l 0 99, SMEMBERS s, ZRANGE z 0 9 WITHSCORES, XREVRANGE s + - COUNT 10, TTL k, TYPE k, SCAN 0 MATCH user:* COUNT 100, INFO memory. KEYS is not allowed (use SCAN).'
            : kind === 'mongodb'
            ? 'Run a read-only MongoDB database command, as Extended JSON. Examples: {"find":"users","filter":{"active":true},"projection":{"email":1},"limit":20}; {"aggregate":"orders","pipeline":[{"$group":{"_id":"$status","n":{"$sum":1}}}]}; {"count":"users","query":{}}. Returns up to 200 documents.'
            : `Run one read-only SQL statement (SELECT, SHOW, DESCRIBE, EXPLAIN, WITH${kind === 'sqlite' ? ', PRAGMA' : ''}) on a ${k.label} connection. Returns columns and up to 200 rows. The database enforces read-only.`,
          inputSchema: { properties: { query: { type: 'string' }, limit: { type: 'number', description: 'Max rows, default 200' } }, required: ['query'] },
          async handler(ctx, a, call) { call.detail = 'query: ' + String(a.query).slice(0, 200); return run(ctx, a.query, { write: false, limit: Math.min(1000, Number(a.limit) || 200) }); } },
        { name: `${p}_execute`, perm: 'exec',
          description: `Run a statement that changes data or schema on a ${k.label} connection (${kind === 'mongodb' ? 'insert, update, delete, createIndexes … as a JSON command' : kind === 'redis' ? 'SET, DEL, HSET, EXPIRE, LPUSH …, one command per line' : 'INSERT, UPDATE, DELETE, CREATE …'}). Only works when the connection's owner allowed changes. Prefer ${p}_query for reading; state what you will change before doing it.`,
          inputSchema: { properties: { query: { type: 'string' } }, required: ['query'] },
          async handler(ctx, a, call) { call.detail = 'execute: ' + String(a.query).slice(0, 200); return run(ctx, a.query, { write: true, limit: 200 }); } },
      ],
    });
  }
  webdesk.log('ready: mysql, postgres, mongodb, redis, sqlite');
}
export { looksLikeWrite };
