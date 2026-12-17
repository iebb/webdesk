// What the API, sockets and agents share about a saved connection: the context its plugin gets, how a
// submitted form is split into config and secrets, and what the browser may see of it.
import * as plugins from '../plugins/host.js';
import { Upstreams, Users } from './store.js';
import { httpError } from '../http/io.js';

export function ctxFor(u, s) {
  return {
    upstream: { id: u.id, kind: u.kind, name: u.name, config: { ...u.config } },
    get secrets() { return Upstreams.secrets(u); },
    session: { user: s.user, csrf: s.csrf, publicMode: s.publicMode, viaAgent: s.viaAgent || null, role: Users.isAdmin(Users.get(s.user)) ? 'admin' : 'user' },
    access: Upstreams.access(u, s.user), // 'owner' | 'manage' | 'use'
    owner: u.owner,
    saveSecrets: async (o) => { Upstreams.update(u, { secrets: o }); },
    saveConfig: async (o) => { Upstreams.update(u, { config: o }); },
    log: (...a) => console.log(`[${u.kind}:${u.id}]`, ...a),
  };
}

// Split a submitted form into config / secrets using the adapter's field list.
export function splitFields(a, values = {}, partial = false) {
  const config = {}, secrets = {};
  for (const f of a.fields) {
    if (!(f.key in values)) { if (!partial && f.default !== undefined) config[f.key] = f.default; continue; }
    let v = values[f.key];
    if (f.type === 'checkbox') v = !!v;
    else if (f.type === 'number') v = v === '' || v == null ? undefined : Number(v);
    else v = v == null ? '' : String(v).slice(0, 64 << 10);
    if (f.secret) { if (v !== '') secrets[f.key] = v; } // empty secret on edit = keep the stored one
    else if (v !== undefined) config[f.key] = v;
  }
  return { config, secrets };
}

export async function view(u, s) {
  const a = plugins.protocol(u.kind);
  const secrets = Upstreams.secrets(u);
  let signedIn = null;
  if (a?.login) signedIn = a.isSignedIn ? !!(await a.isSignedIn(ctxFor(u, s))) : Object.keys(secrets).length > 0;
  const access = Upstreams.access(u, s.user);
  const canManage = access === 'owner' || access === 'manage';
  return { id: u.id, kind: u.kind, name: u.name, owner: u.owner, access, config: canManage ? u.config : {}, secretsSet: canManage ? Object.keys(secrets).filter((k) => secrets[k]) : [],
    shares: access === 'owner' ? (u.shares || []) : undefined, signedIn, available: !!a };
}

/** For plugins (webdesk.connection): another connection of this user, by id or exact name. */
export function resolveConnection(user, ref, { kind, need = 'use' } = {}) {
  const list = Upstreams.listFor(user);
  const u = list.find((x) => x.id === ref) || list.find((x) => x.name === ref);
  if (!u) throw httpError(404, `No connection "${ref}".`);
  if (kind && u.kind !== kind) throw httpError(400, `"${u.name}" is not a ${kind} connection.`);
  const rank = { use: 1, manage: 2, owner: 3 }, access = Upstreams.access(u, user);
  if ((rank[access] || 0) < rank[need]) throw httpError(403, `You need ${need} access to "${u.name}".`);
  const adapter = plugins.protocol(u.kind);
  if (!adapter) throw httpError(503, `The ${u.kind} plugin is turned off.`);
  return { ctx: ctxFor(u, { user, csrf: '', publicMode: false }), adapter };
}
