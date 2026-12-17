// The in-app assistant: status, each user's own credentials or subscription, and the admin's defaults.
import { route } from '../http/router.js';
import { httpError } from '../http/io.js';
import * as assistant from '../assistant/index.js';
import { Settings } from '../core/store.js';

const ownDeviceOnly = (s, message) => { if (s.publicMode) throw httpError(403, message); };

export default [
  route('GET', '/assistant', ({ s }) => {
    const r = assistant.resolve(s.user);
    return { enabled: !r.error, model: r.model || (r.agent === 'claude' ? 'Claude Code' : r.agent === 'codex' ? 'Codex' : ''), source: r.kind === 'cli' ? r.agent : r.own ? 'own-key' : 'gateway', publicMode: s.publicMode };
  }),
  route('GET', '/assistant/me', ({ user }) => assistant.publicUser(user)),
  route('PUT', '/assistant/me', async ({ s, user, body }) => {
    ownDeviceOnly(s, 'Set up your own assistant credentials on your own device, not a shared computer.');
    await assistant.saveUserConfig(user, await body(8192));
    return assistant.publicUser(user);
  }),
  route('GET', '/assistant/subscription', ({ user, role }) => assistant.subscriptionStatus(user, role)),
  route('POST', '/assistant/subscription', async ({ s, user, role, body }) => {
    ownDeviceOnly(s, 'Sign in with your subscription on your own device, not a shared computer.');
    const b = await body(1024), agent = String(b.agent || '');
    return b.action === 'signout' ? assistant.signOutSubscription(user, role, agent) : assistant.useSubscription(user, role, agent);
  }),

  route('GET', '/admin/assistant', adminView, { admin: true }),
  route('PUT', '/admin/assistant', async ({ body }) => { assistant.saveConfig(await body(8192)); return adminView(); }, { admin: true }),
];

function adminView() {
  const c = assistant.config();
  return { enabled: c.enabled, configured: c.configured, model: c.model, effort: c.effort, baseURL: c.baseURL, models: assistant.MODELS, efforts: assistant.EFFORTS, keyFromEnv: !!process.env.ANTHROPIC_API_KEY && !Settings.secrets().anthropicApiKey };
}
