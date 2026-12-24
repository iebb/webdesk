// A small route table for the JSON API. Each file in server/api exports an array of route(...) entries.
//
//   route('GET', '/things/:id', (c) => ({ ... }))            the returned object is sent as JSON, status 200
//   route('PUT', '/things/:id', handler, { admin: true })    admins only
//   '/files/*' matches any rest, as c.rest (still URL-encoded)
//
// c: { req, res, url, s (web session), user, rec (user record), role, isAdmin, enrolling, params, rest,
//      body(limit?) -> Promise<object>, send(status, object, headers?) }
// A handler that calls c.send, or writes to c.res itself, returns nothing more. Throw httpError(status,
// message) to fail. The first matching entry wins; CSRF has been checked before any handler runs.
import { json, readJson } from './io.js';

export function route(method, pattern, handler, opts = {}) { return { method, segs: pattern.split('/').filter(Boolean), handler, ...opts }; }

/** Decode a part of an address; one that can't be decoded stays as it is. */
export const decode = (x) => { try { return decodeURIComponent(x); } catch { return x; } };
export function match(r, method, parts) {
  if (r.method !== method) return null;
  const params = {};
  for (let i = 0; i < r.segs.length; i++) {
    const seg = r.segs[i];
    if (seg === '*') return { params, rest: parts.slice(i).join('/') };
    if (i >= parts.length) return null;
    if (seg[0] === ':') params[seg.slice(1)] = decode(parts[i]);
    else if (seg !== parts[i]) return null;
  }
  return r.segs.length === parts.length ? { params, rest: '' } : null;
}

/** Run the first matching route. Returns false when there is none. */
export async function dispatch(routes, parts, base) {
  const { req, res } = base;
  for (const r of routes) {
    const hit = match(r, req.method, parts);
    if (!hit) continue;
    if (r.admin && !base.isAdmin) return json(res, 403, { error: 'Admins only' }), true;
    const c = { ...base, ...hit, body: (limit) => readJson(req, limit), send: (status, body, headers) => { json(res, status, body, headers); } };
    const out = await r.handler(c);
    if (!res.headersSent && !res.writableEnded) json(res, 200, out ?? { ok: true });
    return true;
  }
  return false;
}
