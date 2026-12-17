// Which model and credentials a user's chat runs on: the gateway's, or the user's own.
import { Settings, Upstreams, Users, seal, unseal } from '../core/store.js';
import { assertPublicHost, checkUrl } from './baseurl.js';

export const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh'];
export const PROVIDERS = ['gateway', 'apikey', 'claude-cli', 'codex-cli'];
const MODEL_RE = /^[A-Za-z0-9._:/-]{1,100}$/;

export function config() {
  const c = Settings.get().assistant || {};
  const key = Settings.secrets().anthropicApiKey || process.env.ANTHROPIC_API_KEY || '';
  return { enabled: c.enabled !== false && !!key, configured: !!key, model: MODEL_RE.test(c.model || '') ? c.model : 'claude-opus-5-5', effort: EFFORTS.includes(c.effort) ? c.effort : 'medium', baseURL: c.baseURL || '', key };
}
export function saveConfig({ enabled, model, effort, apiKey, baseURL }) {
  const cur = Settings.get().assistant || {};
  Settings.update({
    config: { assistant: { ...cur, ...(enabled !== undefined ? { enabled: !!enabled } : {}), ...(MODEL_RE.test(model || '') ? { model } : {}), ...(EFFORTS.includes(effort) ? { effort } : {}), ...(baseURL !== undefined ? { baseURL: checkUrl(baseURL, true) } : {}) } },
    secrets: apiKey ? { anthropicApiKey: String(apiKey).trim().slice(0, 300) } : undefined,
  });
}

// ---------- per-user provider ----------
const aad = (user) => 'assistant:' + user;
export function userConfig(user) {
  const r = Users.get(user)?.assistant || {};
  let key = ''; try { key = r.sealed ? unseal(r.sealed, aad(user)).apiKey || '' : ''; } catch {}
  return { provider: PROVIDERS.includes(r.provider) ? r.provider : 'gateway', model: MODEL_RE.test(r.model || '') ? r.model : '', baseURL: r.baseURL || '', workspace: r.workspace || '', key };
}
export async function saveUserConfig(user, b = {}) {
  const provider = PROVIDERS.includes(b.provider) ? b.provider : 'gateway';
  const baseURL = checkUrl(b.baseURL, false);
  await assertPublicHost(baseURL);
  if ((provider === 'claude-cli' || provider === 'codex-cli')) {
    const w = b.workspace && Upstreams.get(String(b.workspace), user);
    if (!w || w.kind !== 'workspace' || w.owner !== user) throw Object.assign(new Error('Pick one of your own agent workspaces.'), { status: 400 });
  }
  Users.update(user, (r) => {
    const cur = r.assistant || {};
    r.assistant = { provider, model: MODEL_RE.test(b.model || '') ? b.model : '', baseURL, workspace: String(b.workspace || '').slice(0, 40), sealed: cur.sealed };
    if (b.apiKey) r.assistant.sealed = seal({ apiKey: String(b.apiKey).trim().slice(0, 300) }, aad(user));
    if (b.clearKey) delete r.assistant.sealed;
  });
}
export function publicUser(user) {
  const u = userConfig(user);
  return { provider: u.provider, model: u.model, baseURL: u.baseURL, workspace: u.workspace, keySet: !!u.key, gatewayAvailable: config().enabled,
    workspaces: Upstreams.listFor(user).filter((x) => x.kind === 'workspace' && x.owner === user).map((x) => ({ id: x.id, name: x.name })) };
}

/** What this user's chat runs on, or { error }. */
export function resolve(user) {
  const g = config(), u = userConfig(user);
  if (u.provider === 'apikey') {
    if (!u.key) return { error: 'Add your API key under Sign-in & security → Assistant.' };
    return { kind: 'api', key: u.key, baseURL: u.baseURL, model: u.model || g.model, effort: g.effort, own: true };
  }
  if (u.provider === 'claude-cli' || u.provider === 'codex-cli') {
    if (!u.workspace) return { error: 'Sign in with your subscription under Settings → Assistant & agents.' };
    return { kind: 'cli', agent: u.provider === 'claude-cli' ? 'claude' : 'codex', workspace: u.workspace, own: true };
  }
  if (!g.enabled) return { error: g.configured ? 'The assistant is turned off on this gateway. You can use your own API key or Claude/Codex login under Sign-in & security.' : 'No gateway key is set. Use your own API key or Claude/Codex login under Sign-in & security, or ask an admin to add one.' };
  return { kind: 'api', key: g.key, baseURL: g.baseURL, model: u.model || g.model, effort: g.effort, own: false };
}
