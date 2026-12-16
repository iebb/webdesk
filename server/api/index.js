// The JSON API for signed-in users, under /api. Add a feature: write a file here that exports its
// routes (see http/router.js) and list it below.
import { dispatch } from '../http/router.js';
import { json, readJson } from '../http/io.js';
import * as auth from '../auth.js';
import * as identity from '../identity.js';
import { Users } from '../store.js';
import session from './session.js';
import personal from './personal.js';
import assistant from './assistant.js';
import admin from './admin.js';
import agents from './agents.js';
import plugins from './plugins.js';
import imports from './import.js';
import upstreams from './upstreams.js';

export const routes = [...session, ...personal, ...assistant, ...admin, ...agents, ...plugins, ...imports, ...upstreams];

export async function api(req, res, url, s) {
  if (req.method !== 'GET' && !(auth.originOk(req) && auth.csrfOk(req, s))) return json(res, 403, { error: 'CSRF check failed' });
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
  const rec = Users.get(s.user), isAdmin = Users.isAdmin(rec);
  const base = { req, res, url, s, user: s.user, rec, isAdmin, role: isAdmin ? 'admin' : 'user', enrolling: !Users.hasMethod(rec) };
  if (await dispatch(routes, parts, base)) return;
  if (await identity.accountApi(req, res, parts, s, { json, readJson })) return; // sign-in methods, users, phone sign-in
  json(res, 404, { error: 'Not found' });
}
