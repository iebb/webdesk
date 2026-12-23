// Jump hosts (ProxyJump): a connection can go through another of its owner's SSH connections.
// Someone the connection is shared with uses the jump host too, but never sees its settings or credentials.
import { ctxFor } from '#server/core/connections.js';
import { Upstreams } from '#server/core/store.js';

const MAX_HOPS = 4;
const err = (status, message) => Object.assign(new Error(message), { status });
const own = (owner, id) => { const u = Upstreams.get(String(id), owner); return u?.owner === owner && u.kind === 'ssh' ? u : null; };

/** The connections to go through, the first one to dial first. Throws when one is missing or they form a loop. */
function chain(owner, start, self) {
  const list = [], seen = new Set([self]);
  for (let id = start; id;) {
    const u = own(owner, id);
    if (!u) throw err(400, 'The jump host for this connection no longer exists. Pick another one in its settings.');
    if (seen.has(u.id)) throw err(400, 'These jump hosts lead back to each other.');
    if (list.length >= MAX_HOPS) throw err(400, `At most ${MAX_HOPS} jump hosts in a row.`);
    seen.add(u.id); list.unshift(u); id = u.config.jump;
  }
  return list;
}

/** A context per jump host. Only the owner may trust a jump host's key: a manager of the target isn't its manager. */
export function jumpContexts(ctx) {
  return chain(ctx.owner, ctx.upstream.config.jump, ctx.upstream.id).map((u) => Object.assign(ctxFor(u, { ...ctx.session, user: ctx.owner }), { session: ctx.session, access: ctx.access === 'owner' ? 'owner' : 'use' }));
}

/** Checks a submitted form: only the owner picks the jump host, or changes where it leads. */
export function checkJump({ config, previous, owner, access, id }) {
  const changed = (k) => k in config && String(config[k] ?? '') !== String(previous[k] ?? '');
  if (access !== 'owner' && (changed('jump') || (previous.jump && (changed('host') || changed('port'))))) throw err(403, 'Only the owner can change the jump host, or the address behind it.');
  if (config.jump && changed('jump')) chain(owner, config.jump, id);
}
