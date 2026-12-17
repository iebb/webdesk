// Admin: users, invites and the Google sign-in settings.
import { route } from '../http/router.js';
import { httpError } from '../http/io.js';
import { revokeAllFor } from '../agents/agents.js';
import { createInvite } from '../auth/invites.js';
import { originOf } from '../auth/origin.js';
import * as auth from '../auth/sessions.js';
import { Settings, Users, UsersAdmin } from '../core/store.js';

const admin = { admin: true };

export default [
  route('GET', '/admin/settings', ({ req }) => {
    const c = Settings.get();
    return { googleClientId: c.googleClientId || '', googleSecretSet: !!Settings.secrets().googleClientSecret, googleFromEnv: !!process.env.GOOGLE_CLIENT_ID, redirectUri: originOf(req) + '/auth/google/callback' };
  }, admin),
  route('PUT', '/admin/settings', async ({ body }) => {
    const b = await body(8192);
    Settings.update({ config: { googleClientId: String(b.googleClientId || '').trim().slice(0, 200) }, secrets: b.googleClientSecret ? { googleClientSecret: String(b.googleClientSecret).trim().slice(0, 200) } : undefined });
  }, admin),

  route('GET', '/admin/users', () => Users.all().map((u) => ({ name: u.name, role: u.role === 'user' ? 'user' : 'admin', methods: Users.methods(u), createdAt: u.createdAt })), admin),
  // A new user, or with recover: a recovery link for an existing one.
  route('POST', '/admin/users', async ({ req, user, body, send }) => {
    const b = await body(4096), name = String(b.name || '').trim();
    if (!/^[A-Za-z0-9._@-]{2,64}$/.test(name) || ['__proto__', 'constructor', 'prototype'].includes(name)) throw httpError(400, 'Use 2–64 letters, digits, dot, dash, underscore or @.');
    if (Users.get(name) && !b.recover) throw httpError(409, 'That user already exists.');
    const token = createInvite(name, b.role === 'admin' ? 'admin' : 'user', user);
    send(201, { link: `${originOf(req)}/#invite=${token}`, expiresInHours: 72 });
  }, admin),
  route('DELETE', '/admin/users/:name', ({ user, params: { name } }) => {
    if (name === user) throw httpError(400, 'You cannot remove yourself.');
    UsersAdmin.remove(name); auth.logoutAllFor(name); revokeAllFor(name);
  }, admin),
];
