// Saved connections ("upstreams"): create, change, share, sign in, list devices, open a viewer.
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { route } from '../http/router.js';
import { httpError } from '../http/io.js';
import * as hooks from '../core/hooks.js';
import * as plugins from '../plugins/host.js';
import { ctxFor, splitFields, view } from '../core/connections.js';
import { Upstreams, Users } from '../core/store.js';

const LOGIN_TTL = 5 * 60_000;
const logins = new Map(); // loginId -> { upstreamId, owner, state, expires }
const changed = (event, user, u) => hooks.emit(event, { user, upstream: { id: u.id, kind: u.kind, name: u.name } });
const notFound = () => httpError(404, 'Not found');

// A user signed in by invite must add a sign-in method before using connections.
const ready = (c) => { if (c.enrolling) throw httpError(403, 'Add a passkey, Google account or password first.', { enroll: true }); };
const denied = ({ ctx, u }) => httpError(403, ctx.access === 'use' ? `Only ${u.owner} or a manager can change this shared connection.` : 'Not allowed');
const needManage = (c) => { if (c.ctx.access !== 'owner' && c.ctx.access !== 'manage') throw denied(c); };
const needOwner = (c, message) => { if (c.ctx.access !== 'owner') throw httpError(403, message); };

/** A route on one connection: adds c.u (connection), c.a (its plugin's adapter) and c.ctx (plugin context). */
const on = (method, path, handler) => route(method, `/upstreams/:id${path}`, (c) => {
  ready(c);
  const u = Upstreams.get(c.params.id, c.user);
  if (!u) throw httpError(404, 'Upstream not found');
  const a = plugins.protocol(u.kind);
  if (!a) throw httpError(503, `Protocol ${u.kind} is not available on this gateway`);
  return handler({ ...c, u, a, ctx: ctxFor(u, c.s) });
});

export default [
  route('GET', '/upstreams', (c) => { ready(c); return Promise.all(Upstreams.listFor(c.user).map((u) => view(u, c.s))); }),
  route('POST', '/upstreams', async (c) => {
    ready(c);
    const { s, user } = c, body = await c.body();
    const a = plugins.protocol(body.kind);
    if (!a) throw httpError(400, 'Unknown protocol');
    const { config, secrets } = splitFields(a, body.values);
    if (a.validate) Object.assign(config, (await a.validate({ config, secrets, stored: {}, user: user, owner: user, access: 'owner', previous: {} }))?.config || {});
    const missing = a.fields.filter((f) => f.required && (f.secret ? !secrets[f.key] : config[f.key] === undefined || config[f.key] === ''));
    if (missing.length) throw httpError(400, `Missing: ${missing.map((f) => f.label).join(', ')}`);
    const u = Upstreams.create(user, a.kind, String(body.name || a.label).slice(0, 80), config, secrets);
    console.log(`[api] ${user} added ${a.kind} upstream ${u.id}`);
    changed('upstream.create', user, u);
    c.send(201, await view(u, s));
  }),

  on('PUT', '', async (c) => {
    needManage(c);
    const { u, a, ctx, user } = c, body = await c.body();
    const { config, secrets } = splitFields(a, body.values || {}, true);
    if (a.validate) Object.assign(config, (await a.validate({ config, secrets, stored: Upstreams.secrets(u), user, owner: u.owner, access: ctx.access, previous: u.config, id: u.id }))?.config || {});
    Upstreams.update(u, { name: body.name ? String(body.name).slice(0, 80) : undefined, config, secrets });
    changed('upstream.update', user, u);
    return view(u, c.s);
  }),
  on('DELETE', '', async (c) => {
    needOwner(c, 'Only the owner can delete this connection.');
    const { u, a, ctx, user } = c;
    if (a.login?.logout) await a.login.logout(ctx).catch((e) => ctx.log('logout failed', e.message));
    Upstreams.remove(u);
    changed('upstream.delete', user, u);
  }),

  on('PUT', '/shares', async (c) => {
    needOwner(c, 'Only the owner can change sharing.');
    const { u, ctx, user } = c, b = await c.body(32 << 10);
    const seen = new Set(), shares = [];
    for (const x of Array.isArray(b.shares) ? b.shares : []) {
      const to = String(x.to || ''), role = x.role === 'manage' ? 'manage' : 'use';
      if (seen.has(to)) continue;
      if (to !== 'everyone' && !(to.startsWith('user:') && Users.get(to.slice(5)) && to.slice(5) !== u.owner)) throw httpError(400, `Unknown user ${to.slice(5) || to}`);
      seen.add(to); shares.push({ to, role });
    }
    Upstreams.setShares(u, shares);
    ctx.log(`sharing set by ${user}: ${shares.map((x) => `${x.to}=${x.role}`).join(', ') || 'private'}`);
    changed('upstream.update', user, u);
    return view(u, c.s);
  }),

  on('GET', '/devices', ({ a, ctx }) => a.listDevices(ctx)),
  // ?mode=<action> picks one of the protocol's actions (desktop, terminal, files, ...).
  on('GET', '/devices/:device/viewer', async ({ req, url, params, u, a, ctx }) => {
    const asked = url.searchParams.get('mode'), mode = a.resolvedActions[asked] ? asked : a.defaultAction;
    return { upstream: { id: u.id, kind: u.kind, name: u.name }, viewer: a.resolvedActions[mode].viewer, mode, viewerConfig: a.viewerConfig ? await a.viewerConfig(ctx, params.device, req, mode) : {} };
  }),

  // Account sign-in by QR (protocols with login).
  on('POST', '/login/start', async (c) => {
    const { u, a, ctx, user } = c;
    if (!a.login) throw notFound();
    needManage(c);
    const { qr, state, hint } = await a.login.start(ctx);
    const loginId = crypto.randomBytes(16).toString('base64url');
    for (const [id, l] of logins) if (l.expires < Date.now()) logins.delete(id);
    logins.set(loginId, { upstreamId: u.id, owner: user, state, expires: Date.now() + LOGIN_TTL });
    return { loginId, hint, qrDataUrl: await QRCode.toDataURL(qr, { margin: 1, width: 280 }) };
  }),
  on('POST', '/login/poll', async (c) => {
    const { u, a, ctx, user } = c;
    if (!a.login) throw notFound();
    needManage(c);
    const id = String((await c.body()).loginId), l = logins.get(id);
    if (!l || l.owner !== user || l.upstreamId !== u.id || l.expires < Date.now()) return { status: 'expired' };
    const r = await a.login.poll(ctx, l.state);
    if (r.state) l.state = r.state;
    if (r.status === 'done') { Upstreams.update(u, { config: r.config, secrets: r.secrets }); ctx.log('account signed in'); }
    if (['done', 'expired', 'error'].includes(r.status)) logins.delete(id);
    return { status: r.status, message: r.message };
  }),
  on('POST', '/login/logout', async (c) => {
    const { u, a, ctx } = c;
    if (!a.login) throw notFound();
    needManage(c);
    if (a.login.logout) await a.login.logout(ctx);
    Upstreams.update(u, { secrets: {}, replaceSecrets: true });
  }),

  // Plugin actions are for owners and managers unless the plugin opts a specific action in for 'use' shares.
  on('POST', '/x/:action', async (c) => {
    const { a, ctx, params } = c;
    if (!a.action) throw notFound();
    if (ctx.access === 'use' && !(a.sharedActions || []).includes(params.action)) throw denied(c);
    return a.action(ctx, params.action, await c.body());
  }),
];
