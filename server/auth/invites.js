// Invites: one-time links that create a user, or recover an existing one.
import crypto from 'node:crypto';
import { JsonFile, Users } from '../core/store.js';
import { revokeAllFor } from '../agents/agents.js';
import * as auth from './sessions.js';

const invites = new JsonFile('invites.json', {}); // sha256(token) -> { user, role, expires, by }
const hashTok = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
export function createInvite(user, role, by, ttlMs = 72 * 3_600_000) {
  const token = crypto.randomBytes(24).toString('base64url');
  for (const [k, v] of Object.entries(invites.data)) if (v.user === user || v.expires < Date.now()) delete invites.data[k];
  invites.data[hashTok(token)] = { user, role, by, expires: Date.now() + ttlMs };
  invites.save();
  return token;
}
/** Links for a removed user, and links they made for others, stop working. */
export function forgetInvites(user) { for (const [k, v] of Object.entries(invites.data)) if (v.user === user || v.by === user) delete invites.data[k]; invites.save(); }
export function bootstrap(log = console.log) {
  if (Users.list().length) return;
  const token = createInvite('admin', 'admin', 'setup', 24 * 3_600_000);
  const base = process.env.WEBREMOTE_PUBLIC_URL || `http://localhost:${process.env.WEBREMOTE_PORT || 8443}`;
  log(`\n  First-run setup: open ${base.replace(/\/$/, '')}/#invite=${token}\n  (valid 24 h, one use; restart prints a new one until an admin exists)\n`);
}
/** Use an invite. Returns the user's name, or null when the link is invalid or has expired. */
export function redeemInvite(token) {
  const k = hashTok(token), inv = invites.data[k];
  if (!inv || inv.expires < Date.now()) return null;
  delete invites.data[k]; invites.save();
  if (!Users.get(inv.user)) Users.set(inv.user, { role: inv.role, createdAt: Date.now(), passkeys: [], google: [] });
  else { // re-invite = account recovery: old sign-in methods (possibly an attacker's) and sessions are dropped
    Users.update(inv.user, (r) => { r.role = inv.role; delete r.password; delete r.totp; r.passkeys = []; r.google = []; r.ext = []; r.devices = []; });
    auth.logoutAllFor(inv.user); revokeAllFor(inv.user);
  }
  return inv.user;
}
