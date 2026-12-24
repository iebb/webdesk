// Admin pages: session policy, updates, add-ons, plugins. (Users and Google sign-in: users.js.)
import { route } from '../http/router.js';
import { httpError } from '../http/io.js';
import * as auth from '../auth/sessions.js';
import * as live from '../http/live.js';
import * as addons from '../services/addons.js';
import * as plugins from '../plugins/host.js';
import * as updates from '../services/updates.js';

const admin = { admin: true };
const addonView = () => ({ autoInstall: addons.autoInstall(), items: addons.status() });
const addonJob = (verb) => ({ params }) => { addons.start(verb, params.id).catch(() => {}); return addonView(); };

export default [
  route('GET', '/admin/sessions', () => ({ ...auth.sessionPolicy(), defaults: auth.SESSION_DEFAULTS }), admin),
  route('PUT', '/admin/sessions', async ({ body }) => auth.saveSessionPolicy(await body(1024)), admin),

  route('GET', '/admin/updates', () => updates.status(), admin),
  route('POST', '/admin/updates', async ({ s, user, body }) => {
    if (!auth.isFresh(s)) throw httpError(403, 'For safety, sign out and sign in again (within 10 minutes) to update.', { reauth: true });
    updates.request((await body(1024)).ref || 'latest', user);
    return updates.status();
  }, admin),

  route('GET', '/admin/addons', addonView, admin),
  route('PUT', '/admin/addons', async ({ body }) => { addons.setAutoInstall((await body(1024)).autoInstall); return addonView(); }, admin),
  route('POST', '/admin/addons/:id/install', addonJob('install'), admin),
  route('POST', '/admin/addons/:id/remove', addonJob('remove'), admin),

  route('GET', '/admin/plugins', () => plugins.adminList(), admin),
  route('PUT', '/admin/plugins/:id', async ({ params: { id }, body }) => {
    const b = await body(64 << 10);
    if (!plugins.plugins.has(id)) throw httpError(404, 'No such plugin');
    if (typeof b.enabled === 'boolean') { plugins.setEnabled(id, b.enabled); if (!b.enabled) live.closePlugin(id, 4403, 'This plugin was turned off'); }
    if (b.values) plugins.saveSettings(id, b.values);
    return plugins.adminList().find((p) => p.id === id);
  }, admin),
];
