// The JSON API for signed-in users, under /api. Add a feature: write a file here that exports its
// routes (see http/router.js) and list it below.
import { dispatch } from '../http/router.js';
import { json } from '../http/io.js';
import * as auth from '../auth/sessions.js';
import { Users } from '../core/store.js';
import session from './session.js';
import account from './account.js';
import users from './users.js';
import personal from './personal.js';
import assistant from './assistant.js';
import admin from './admin.js';
import agents from './agents.js';
import plugins from './plugins.js';
import previews from './previews.js';
import imports from './import.js';
import upstreams from './upstreams.js';

export const routes = [...session, ...account, ...users, ...personal, ...assistant, ...admin, ...agents, ...plugins, ...previews, ...imports, ...upstreams];

export async function api(req, res, url, s) {
  // Previewed apps can live under the same domain as webdesk, where even a Strict cookie is sent. They have no business here.
  if (req.headers['sec-fetch-site'] === 'same-site') return json(res, 403, { error: 'Not from another site' });
  if (req.method !== 'GET' && !(auth.originOk(req) && auth.csrfOk(req, s))) return json(res, 403, { error: 'CSRF check failed' });
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
  const rec = Users.get(s.user), isAdmin = Users.isAdmin(rec);
  const base = { req, res, url, s, user: s.user, rec, isAdmin, role: isAdmin ? 'admin' : 'user', enrolling: !Users.hasMethod(rec) };
  if (await dispatch(routes, parts, base)) return;
  json(res, 404, { error: 'Not found' });
}
