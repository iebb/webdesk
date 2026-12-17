// A user's sign-in methods.
import * as plugins from '../plugins/host.js';
import { Users } from '../core/store.js';
import { extKey } from './external.js';
import * as auth from './sessions.js';

export const freshOrEnrolling = (s) => auth.isFresh(s) || !Users.hasMethod(Users.get(s.user));
/** What the account page shows. No secrets. */
export function accountView(name) {
  const r = Users.get(name) || {};
  return {
    user: name, role: r.role === 'user' ? 'user' : 'admin',
    password: !!(r.password && r.totp),
    passkeys: (r.passkeys || []).map((k) => ({ id: k.id, name: k.name, createdAt: k.createdAt, lastUsed: k.lastUsed, synced: !!k.backedUp })),
    google: (r.google || []).map((g) => ({ sub: g.sub, email: g.email, linkedAt: g.linkedAt, lastUsed: g.lastUsed })),
    ext: (r.ext || []).map((x) => ({ provider: x.provider, label: x.label, subject: x.subject, name: plugins.signinProviders().find((pr) => extKey(pr) === x.provider)?.label || x.provider, linkedAt: x.linkedAt, lastUsed: x.lastUsed })),
  };
}

/** Would this user still have a way to sign in after `change`? */
export function keepsMethod(user, change) {
  const r = Users.get(user) || {};
  const c = structuredClone({ password: r.password, totp: r.totp, passkeys: r.passkeys || [], google: r.google || [], ext: r.ext || [] });
  change(c);
  return Users.hasMethod(c);
}
