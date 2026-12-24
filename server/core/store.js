// Persistent state: users and upstreams (one JSON file each, see JsonFile).
// Upstream secrets are sealed with AES-256-GCM under the master key; the key comes
// from WEBREMOTE_MASTER_KEY (base64, 32 bytes) or data/master.key (created 0600).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA_DIR = process.env.WEBREMOTE_DATA_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

function loadMasterKey() {
  if (process.env.WEBREMOTE_MASTER_KEY) {
    const k = Buffer.from(process.env.WEBREMOTE_MASTER_KEY, 'base64');
    if (k.length !== 32) throw new Error('WEBREMOTE_MASTER_KEY must be 32 bytes, base64');
    return k;
  }
  const file = path.join(DATA_DIR, 'master.key');
  if (!fs.existsSync(file)) {
    replaceFile(file, crypto.randomBytes(32).toString('base64'), true);
    console.warn(`[store] generated ${file}; set WEBREMOTE_MASTER_KEY from a KMS in production`);
  }
  const k = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
  if (k.length !== 32) throw new Error(`${file} is damaged. Restore it from a backup: without it, saved passwords and keys can't be read.`);
  return k;
}
const MASTER = loadMasterKey();
export const DATA = DATA_DIR;
/** A key derived from the master key for one purpose (e.g. one recording); never the master key itself. */
export const subKey = (label) => crypto.createHmac('sha256', MASTER).update('webdesk:' + label).digest();

export function seal(obj, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', MASTER, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(JSON.stringify(obj ?? {}), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
export function unseal(blob, aad) {
  if (!blob) return {};
  const b = Buffer.from(blob, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', MASTER, b.subarray(0, 12));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
}

/** Write a file so that a power cut leaves either the old content or the new one, never half of it. */
function replaceFile(file, text, sync) {
  const tmp = file + '.tmp', fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeFileSync(fd, text); if (sync) fs.fsyncSync(fd); } catch (e) { fs.closeSync(fd); fs.rmSync(tmp, { force: true }); throw e; } // a full disk: the old file stays
  fs.closeSync(fd); fs.renameSync(tmp, file);
}
const parsed = (file) => { const text = fs.readFileSync(file, 'utf8'); try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : null; } catch { return null; } };

/**
 * One JSON file in the data folder, kept in memory as .data.
 * vital: accounts, connections, keys and settings. They are written twice, so a damaged file is replaced by its copy,
 * and webdesk doesn't start (or the plugin doesn't load) when both are damaged. Other files start over instead.
 */
export class JsonFile {
  constructor(name, init, { vital = false } = {}) {
    this.name = name; this.file = path.join(DATA_DIR, name); this.copy = vital ? this.file.replace(/\.json$/, '.copy.json') : null; this.warned = 0;
    this.data = fs.existsSync(this.file) ? parsed(this.file) : init;
    if (!this.data) this.recover(init);
    else if (vital && fs.existsSync(this.file) && !fs.existsSync(this.copy)) this.trySave();
  }
  recover(init) {
    const copy = this.copy && fs.existsSync(this.copy) ? parsed(this.copy) : null;
    if (this.copy && !copy) throw new Error(`${this.file} is damaged. Restore it from a backup (docs/DEPLOYMENT.md, "Backups"), or move it away to start without what was in it.`);
    if (!copy) fs.renameSync(this.file, this.file + '.damaged');
    this.data = copy || init;
    console.warn(`[store] ${this.name} was damaged: ` + (copy ? 'its copy is used instead' : 'starting over without it'));
    if (copy) this.trySave();
  }
  save() {
    const text = JSON.stringify(this.data, null, 2);
    replaceFile(this.file, text, !!this.copy);
    // The copy is never older than the file: it could bring back a removed user. Better none than an old one.
    if (this.copy) try { replaceFile(this.copy, text, true); } catch { fs.rmSync(this.copy, { force: true }); }
  }
  /** Save what may get lost, such as the time something was last used: a full disk must not stop what is going on. */
  trySave() {
    try { this.save(); return true; } catch (e) {
      if (Date.now() - this.warned > 60_000) { this.warned = Date.now(); console.warn(`[store] could not save ${this.name}: ${e.message}`); }
      return false;
    }
  }
}

const users = new JsonFile('users.json', {}, { vital: true });
const upstreams = new JsonFile('upstreams.json', {}, { vital: true });

export const Users = {
  get: (name) => (Object.hasOwn(users.data, String(name)) ? users.data[name] : undefined),
  // Fail closed: only a real record counts. Records from before roles existed (no role) were admins.
  isAdmin: (r) => !!r && typeof r === 'object' && (r.role === 'admin' || r.role === undefined),
  set(name, rec) { users.data[name] = rec; users.save(); },
  /** When this account was made. What is older belonged to someone else who had the same name. */
  since: (name) => Users.get(name)?.createdAt || 0,
  list: () => Object.keys(users.data),
  all: () => Object.entries(users.data).map(([name, r]) => ({ name, ...r })),
  update(name, fn) { const r = Users.get(name); if (!r) return; fn(r); users.save(); return r; },
  /** Like update, for what may get lost (when something was last used): signing in works with a full disk too. */
  note(name, fn) { const r = Users.get(name); if (!r) return; fn(r); users.trySave(); },
  // Each user can sign in with: password+TOTP, passkeys, linked Google accounts.
  methods: (r) => ({ password: !!(r?.password && r?.totp), passkeys: (r?.passkeys || []).length, google: (r?.google || []).length, ext: (r?.ext || []).length }),
  hasMethod(r) { const m = Users.methods(r); return m.password || m.passkeys > 0 || m.google > 0 || m.ext > 0; },
  findBy(pred) { for (const [name, r] of Object.entries(users.data)) if (pred(r)) return { name, rec: r }; return null; },
};

// Upstream record: { id, owner, kind, name, config, sealed, createdAt, updatedAt }
// The AAD binds each secret blob to its upstream id and owner, so blobs cannot be swapped.
const aadOf = (u) => `upstream:${u.id}:${u.owner}`;
export const Upstreams = {
  // Own connections plus those shared with this user (or with everyone).
  listFor: (user) => Object.values(upstreams.data).filter((u) => Upstreams.access(u, user)),
  /** Everyone's connections of one kind, for a plugin that has to clean up. */
  ofKind: (kind) => Object.values(upstreams.data).filter((u) => u.kind === kind),
  get(id, user) { const u = upstreams.data[id]; return u && Upstreams.access(u, user) ? u : undefined; },
  // 'owner' | 'manage' | 'use' | null. Shares: [{ to: 'user:<name>' | 'everyone', role: 'use' | 'manage' }]
  access(u, user) {
    if (u.owner === user) return 'owner';
    let best = null;
    for (const sh of u.shares || []) if (sh.to === 'everyone' || sh.to === `user:${user}`) best = best === 'manage' || sh.role === 'manage' ? 'manage' : 'use';
    return best;
  },
  setShares(u, shares) { u.shares = shares; u.updatedAt = Date.now(); upstreams.save(); return u; },
  // Drop shares that point at a removed user.
  forgetUser(name) { let changed = false; for (const u of Object.values(upstreams.data)) { const n = (u.shares || []).filter((x) => x.to !== `user:${name}`); if (n.length !== (u.shares || []).length) { u.shares = n; changed = true; } } if (changed) upstreams.save(); },
  create(owner, kind, name, config, secrets) {
    const id = crypto.randomBytes(9).toString('base64url');
    const u = { id, owner, kind, name, config: config || {}, createdAt: Date.now(), updatedAt: Date.now() };
    u.sealed = seal(secrets || {}, aadOf(u));
    upstreams.data[id] = u; upstreams.save(); return u;
  },
  update(u, { name, config, secrets, replaceSecrets = false } = {}) {
    if (name !== undefined) u.name = name;
    if (config) u.config = { ...u.config, ...config };
    if (secrets) {
      const cur = replaceSecrets ? {} : unseal(u.sealed, aadOf(u));
      u.sealed = seal({ ...cur, ...secrets }, aadOf(u));
    }
    u.updatedAt = Date.now(); upstreams.save(); return u;
  },
  secrets: (u) => unseal(u.sealed, aadOf(u)),
  remove(u) { delete upstreams.data[u.id]; upstreams.save(); },
};

// Gateway settings editable by admins in the UI (Google client, etc). Secret values are sealed.
const settings = new JsonFile('settings.json', { config: {}, sealed: '' }, { vital: true });
export const Settings = {
  get: () => ({ ...settings.data.config }),
  secrets: () => (settings.data.sealed ? unseal(settings.data.sealed, 'settings') : {}),
  update({ config, secrets } = {}) {
    if (config) settings.data.config = { ...settings.data.config, ...config };
    if (secrets) settings.data.sealed = seal({ ...Settings.secrets(), ...secrets }, 'settings');
    settings.save();
  },
};

export const UsersAdmin = {
  remove(name) { delete users.data[name]; users.save(); for (const u of Object.values(upstreams.data)) if (u.owner === name) Upstreams.remove(u); Upstreams.forgetUser(name); Thumbs.forgetUser(name); },
};

// Last-screen snapshots of remote desktops, per user and device. Sealed like secrets (they show the user's screen).
const thumbs = new JsonFile('thumbs.json', {});
const tkey = (user, up, dev) => `${user}\n${up}:${dev}`;
export const Thumbs = {
  // At most 200 snapshots per user (oldest dropped first), so one user cannot fill the disk.
  put(user, up, dev, image) {
    const k = tkey(user, up, dev);
    const mine = Object.entries(thumbs.data).filter(([x]) => x.startsWith(user + '\n') && x !== k).sort((a, b) => a[1].at - b[1].at);
    for (const [x] of mine.slice(0, Math.max(0, mine.length - 199))) delete thumbs.data[x];
    thumbs.data[k] = { at: Date.now(), sealed: seal({ image }, 'thumb:' + k) }; thumbs.trySave();
  },
  forgetUser(user) { for (const k of Object.keys(thumbs.data)) if (k.startsWith(user + '\n')) delete thumbs.data[k]; thumbs.save(); },
  forUser(user) {
    const out = {};
    for (const [k, v] of Object.entries(thumbs.data)) {
      const [u, key] = k.split('\n'); if (u !== user) continue;
      const up = key.split(':')[0];
      if (!Upstreams.get(up, user)) { delete thumbs.data[k]; continue; }
      try { out[key] = { at: v.at, image: unseal(v.sealed, 'thumb:' + k).image }; } catch {}
    }
    return out;
  },
};
