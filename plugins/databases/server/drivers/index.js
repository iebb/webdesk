// Database drivers: MySQL/MariaDB (mysql2), PostgreSQL (pg), MongoDB (official driver), Redis (ioredis)
// and SQLite (the sqlite3 CLI on an SSH host). Each driver has:
//   schema(conn)                       -> { items: [{ name, type, columns?: [{ name, type }], count? }] }
//   query(conn, text, { write, limit }) -> { columns, rows, docs?, affected?, truncated, ms }
// `conn` = { config, secrets, ssh?(cmd, opts) }. Read-only is enforced by the database where it can be
// (read-only transaction, sqlite3 -readonly, a command allowlist for MongoDB), not only by parsing.
import { mongo } from './mongo.js';
import { mysql } from './mysql.js';
import { postgres } from './postgres.js';
import { redis } from './redis.js';
import { sqlite } from './sqlite.js';

export const DRIVERS = { mysql, postgres, mongodb: mongo, redis, sqlite };
