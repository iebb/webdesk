// What plugins add for signed-in users: connection types, sidebar pages, and their own JSON routes.
import { route } from '../http/router.js';
import { httpError } from '../http/io.js';
import * as auth from '../auth/sessions.js';
import * as plugins from '../plugins/host.js';
import * as record from '../core/record.js';
import { Upstreams } from '../core/store.js';

// /api/plugins/<id>/<path...>
async function pluginRoute({ req, res, url, s, user, role, params, rest, body }) {
  const r = plugins.findRoute(params.id, req.method, '/' + rest);
  if (!r) throw httpError(404, 'Not found');
  const input = req.method === 'GET' || req.method === 'DELETE' ? Object.fromEntries(url.searchParams) : await body();
  return r.handler({ user, role, publicMode: s.publicMode, fresh: auth.isFresh(s), params: r.params, upstreams: () => Upstreams.listFor(user).map((x) => ({ id: x.id, kind: x.kind, name: x.name, owner: x.owner })) }, input, req, res);
}

export default [
  route('GET', '/kinds', () => plugins.publicKinds()),
  route('GET', '/pages', ({ role }) => plugins.pagesFor(role).map(({ plugin, id, path, label, labels, icon, module }) => ({ plugin, id, path, label, labels, icon, module }))),
  // Are sessions being recorded? For the REC badge.
  route('GET', '/recording', () => ({ agent: record.records('agent'), terminal: record.records('terminal'), desktop: record.records('desktop') })),
  ...['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => route(m, '/plugins/:id/*', pluginRoute)),
];
