// Sign-in methods from plugins (webdesk.signin): an identity the request already carries, such as a
// Cloudflare Access login. A user links it once while signed in; afterwards it signs them in.
import * as plugins from '../plugins/host.js';

export const extKey = (pr) => `${pr.plugin}:${pr.id}`;
export async function detected(req) {
  const out = [];
  for (const pr of plugins.signinProviders()) {
    try { const id = await pr.detect(req); if (id?.subject) out.push({ pr, key: extKey(pr), subject: String(id.subject).slice(0, 200), label: String(id.label || id.subject).slice(0, 120) }); }
    catch (e) { console.warn(`[signin] ${extKey(pr)}: ${e.message}`); }
  }
  return out;
}
