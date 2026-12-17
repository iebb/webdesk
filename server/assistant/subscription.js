// Using a Claude or ChatGPT subscription.
import { Upstreams, Users } from '../core/store.js';
import * as plugins from '../plugins/host.js';
import { userConfig } from './config.js';

// ---------- subscriptions (Claude Pro/Max through Claude Code, ChatGPT through Codex) ----------
// The chat runs the official CLI in a private agent workspace that belongs to the user, signed in
// with their own account. webdesk never sees or stores the subscription credentials: they stay in
// that workspace's home, readable only by its sandbox user.
const SUB_AGENTS = { claude: 'claude-cli', codex: 'codex-cli' };
const subWorkspace = (user, agent) => Upstreams.listFor(user).find((x) => x.kind === 'workspace' && x.owner === user && x.config?.assistantFor === agent);
async function workspaceModule(role) {
  const wmod = plugins.service('workspace');
  if (!wmod.canUse(role)) throw Object.assign(new Error('Agent workspaces are limited to admins on this gateway, so subscriptions cannot be used. Ask an admin to allow workspaces for everyone.'), { status: 403 });
  return wmod;
}
/** { claude: {workspace, signedIn, active}, codex: {...} } */
export async function subscriptionStatus(user, role) {
  const u = userConfig(user), out = {};
  let wmod = null; try { wmod = await workspaceModule(role); } catch (e) { return { unavailable: e.message }; }
  for (const agent of Object.keys(SUB_AGENTS)) {
    const w = subWorkspace(user, agent);
    out[agent] = { workspace: w ? { id: w.id, name: w.name } : null, signedIn: w ? (await wmod.loginState(w.id, agent)) === 'signed-in' : false, active: !!w && u.provider === SUB_AGENTS[agent] && u.workspace === w.id };
  }
  return out;
}
/** Make sure the user has a sign-in workspace for `agent`, and use it for chat. */
export async function useSubscription(user, role, agent) {
  if (!SUB_AGENTS[agent]) throw Object.assign(new Error('Unknown subscription'), { status: 400 });
  await workspaceModule(role);
  let w = subWorkspace(user, agent);
  if (!w) w = Upstreams.create(user, 'workspace', agent === 'claude' ? 'Assistant · Claude' : 'Assistant · ChatGPT', { agent, connections: '', allowExec: true, allowFiles: true, assistantFor: agent }, {});
  Users.update(user, (r) => { const cur = r.assistant || {}; r.assistant = { ...cur, provider: SUB_AGENTS[agent], workspace: w.id }; });
  return { workspace: { id: w.id, name: w.name } };
}
export async function signOutSubscription(user, role, agent) {
  const wmod = await workspaceModule(role);
  const w = subWorkspace(user, agent);
  if (w) await wmod.loginState(w.id, agent, 'signout');
  const u = userConfig(user);
  if (w && u.provider === SUB_AGENTS[agent] && u.workspace === w.id) Users.update(user, (r) => { r.assistant = { ...(r.assistant || {}), provider: 'gateway' }; });
  return { ok: true };
}
