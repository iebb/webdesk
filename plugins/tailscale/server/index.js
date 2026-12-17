// Tailscale plugin: a tailnet as a connection.
//
//   * Resources: every device in the tailnet, with online status, OS, Tailscale IPs, tags, key expiry
//     and routes (Tailscale API v2, with an API access token or an OAuth client).
//   * Details view: copy addresses, check whether webdesk itself can reach the device (SSH, RDP, VNC),
//     and add it as an SSH/RDP/VNC connection in one click. webdesk reaches 100.x addresses when the
//     server it runs on is on the tailnet (install Tailscale on the host).
//   * Agent tools: list and inspect devices, read the access policy, check reachability from webdesk
//     (read), and approve or block a device (exec, owners and managers only).
// Credentials only ever go to api.tailscale.com.
import crypto from 'node:crypto';
import { reachable } from '#server/services/probe.js';

const API = (process.env.WEBDESK_TAILSCALE_API || 'https://api.tailscale.com').replace(/\/$/, ''); // override for tests only
const ONLINE_MS = 5 * 60_000;
const ICON = 'M5 10a2 2 0 1 0 0 4a2 2 0 1 0 0 -4zM12 10a2 2 0 1 0 0 4a2 2 0 1 0 0 -4zM19 10a2 2 0 1 0 0 4a2 2 0 1 0 0 -4zM12 17a2 2 0 1 0 0 4a2 2 0 1 0 0 -4zM5 4.3a0.7 0.7 0 1 0 0 1.4a0.7 0.7 0 1 0 0 -1.4zM12 4.3a0.7 0.7 0 1 0 0 1.4a0.7 0.7 0 1 0 0 -1.4zM19 4.3a0.7 0.7 0 1 0 0 1.4a0.7 0.7 0 1 0 0 -1.4zM5 18.3a0.7 0.7 0 1 0 0 1.4a0.7 0.7 0 1 0 0 -1.4zM19 18.3a0.7 0.7 0 1 0 0 1.4a0.7 0.7 0 1 0 0 -1.4z';
export const PORTS = { ssh: 22, rdp: 3389, vnc: 5900 };
const err = (message, status = 400) => Object.assign(new Error(message), { status });

// ---------------- API client ----------------
const oauthTokens = new Map(); // sha256(client id + secret) -> { token, until }
async function bearer(cfg, sec) {
  if (sec.apiKey) return String(sec.apiKey).trim();
  if (cfg.oauthClientId && sec.oauthClientSecret) {
    const key = crypto.createHash('sha256').update(`${cfg.oauthClientId}\n${sec.oauthClientSecret}`).digest('hex');
    const hit = oauthTokens.get(key);
    if (hit && hit.until > Date.now()) return hit.token;
    const r = await fetch(`${API}/api/v2/oauth/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'error', signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({ client_id: String(cfg.oauthClientId).trim(), client_secret: String(sec.oauthClientSecret).trim() }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw err('Tailscale refused the OAuth client. Check its id, secret and scopes (devices:read, policy_file:read).');
    oauthTokens.set(key, { token: j.access_token, until: Date.now() + Math.max(60, (Number(j.expires_in) || 3600) - 60) * 1000 });
    return j.access_token;
  }
  throw err('Add a Tailscale API access token or an OAuth client to this connection.');
}
export async function call(cfg, sec, method, path, body) {
  const token = await bearer(cfg, sec);
  const r = await fetch(`${API}/api/v2${path}`, {
    method, redirect: 'error', signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).catch((e) => { throw err(`Could not reach the Tailscale API: ${e.cause?.code || e.message}`, 502); });
  const text = await r.text();
  let j = null; try { j = text ? JSON.parse(text) : null; } catch {}
  if (r.status === 401) throw err('Tailscale refused the credentials. The token may have expired.');
  if (r.status === 403) throw err(`Tailscale says the credentials lack permission for this${j?.message ? ': ' + j.message : ''}.`);
  if (r.status === 404) throw err('Tailscale could not find that (check the tailnet name or device).', 404);
  if (!r.ok) throw err(`Tailscale API: ${j?.message || 'HTTP ' + r.status}`, 502);
  return j;
}
const tailnet = (cfg) => encodeURIComponent(String(cfg.tailnet || '-').trim() || '-');

/** One API device -> what webdesk shows and agents get. */
export function shape(d, now = Date.now()) {
  const addrs = Array.isArray(d.addresses) ? d.addresses.map(String) : [];
  const ip4 = addrs.find((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a)), ip6 = addrs.find((a) => a.includes(':'));
  const seen = d.lastSeen ? Date.parse(d.lastSeen) : NaN;
  const online = typeof d.connectedToControl === 'boolean' ? d.connectedToControl : Number.isFinite(seen) ? now - seen < ONLINE_MS : undefined;
  const fqdn = String(d.name || '');
  return {
    id: String(d.id || d.nodeId || ''), nodeId: String(d.nodeId || ''),
    name: fqdn.split('.')[0] || String(d.hostname || d.id || ''), hostname: String(d.hostname || ''), fqdn,
    ip: ip4 || ip6 || '', addresses: addrs, os: String(d.os || ''), user: String(d.user || ''), tags: Array.isArray(d.tags) ? d.tags : [],
    online, lastSeen: d.lastSeen || null, authorized: d.authorized !== false,
    keyExpiryDisabled: !!d.keyExpiryDisabled, keyExpiry: d.keyExpiryDisabled ? null : d.expires || null,
    clientVersion: String(d.clientVersion || ''), updateAvailable: !!d.updateAvailable, blocksIncoming: !!d.blocksIncomingConnections,
    routes: { advertised: d.advertisedRoutes || [], enabled: d.enabledRoutes || [] },
  };
}

// A short cache so the Resources view, the details view and agents don't each call the API.
const cache = new Map(); // upstream id -> { at, sig, list }
async function devices(ctx, { fresh = false } = {}) {
  const cfg = ctx.upstream.config, sec = ctx.secrets;
  const sig = crypto.createHash('sha256').update(JSON.stringify([cfg.tailnet, cfg.oauthClientId, sec.apiKey, sec.oauthClientSecret])).digest('hex');
  const hit = cache.get(ctx.upstream.id);
  if (!fresh && hit && hit.sig === sig && Date.now() - hit.at < 20_000) return hit.list;
  const j = await call(cfg, sec, 'GET', `/tailnet/${tailnet(cfg)}/devices?fields=all`);
  const list = (j?.devices || []).map((d) => shape(d)).sort((a, b) => (b.online === true) - (a.online === true) || a.name.localeCompare(b.name));
  if (cache.size > 200) cache.clear();
  cache.set(ctx.upstream.id, { at: Date.now(), sig, list });
  return list;
}
/** By id, node id, name, MagicDNS name, hostname or Tailscale IP. */
export function find(list, ref) {
  const r = String(ref || '').trim().toLowerCase();
  if (!r) throw err('Say which device (name, IP or id).');
  const d = list.find((x) => [x.id, x.nodeId, x.name, x.fqdn, x.fqdn.replace(/\.$/, ''), x.hostname, ...x.addresses].some((v) => String(v).toLowerCase() === r));
  if (!d) throw err(`No device "${ref}" in this tailnet.`, 404);
  return d;
}
async function check(d, ports) {
  const out = {};
  await Promise.all(Object.entries(ports).map(async ([k, port]) => { out[k] = d.ip ? await reachable(d.ip, port) : false; }));
  return out;
}

export default function setup(webdesk) {
  webdesk.protocol({
    kind: 'tailscale', icon: ICON, category: 'network', monogram: 'TS', shortLabel: 'Tailscale', order: 60,
    label: 'Tailscale tailnet',
    description: 'Every device in your tailnet with its status and addresses; add any of them as an SSH, RDP or VNC connection.',
    actions: { info: { viewer: 'device.js', label: 'Details', icon: 'search' } },
    sharedActions: ['device', 'probe'],
    fields: [
      { key: 'tailnet', label: 'Tailnet (blank = the one the credentials belong to)', type: 'text', default: '-' },
      { key: 'apiKey', label: 'API access token (tskey-api-…; Settings → Keys in the Tailscale admin console)', type: 'password', secret: true },
      { key: 'oauthClientId', label: 'Or an OAuth client id (scopes: devices:read, policy_file:read; devices:core to approve devices)', type: 'text' },
      { key: 'oauthClientSecret', label: 'OAuth client secret', type: 'password', secret: true },
    ],
    // Check new credentials right away, so a wrong token shows up when saving, not later.
    async validate({ config, secrets, stored = {}, previous = {} }) {
      const cfg = { ...previous, ...config }, sec = { ...stored, ...secrets };
      if (!sec.apiKey && !(cfg.oauthClientId && sec.oauthClientSecret)) throw err('Add an API access token, or an OAuth client id and secret.');
      if (secrets.apiKey || secrets.oauthClientSecret || 'tailnet' in config || 'oauthClientId' in config) await call(cfg, sec, 'GET', `/tailnet/${tailnet(cfg)}/devices`);
      return {};
    },
    async listDevices(ctx) {
      return (await devices(ctx)).map((d) => ({ id: d.id, name: d.name, platform: d.os || 'Tailscale', online: d.online, probed: true, actions: ['info'] }));
    },
    async viewerConfig(ctx) { return { csrf: ctx.session.csrf, publicMode: ctx.session.publicMode }; },
    async action(ctx, name, body = {}) {
      if (name === 'device') return find(await devices(ctx, { fresh: !!body.fresh }), body.id);
      if (name === 'probe') return check(find(await devices(ctx), body.id), PORTS);
      throw err('Unknown action', 404);
    },
    tools: [
      { name: 'tailscale_devices', perm: 'read',
        description: 'List the devices in a Tailscale tailnet: name, Tailscale IP, OS, online, tags, user, whether approved, key expiry and update status.',
        inputSchema: { properties: { online_only: { type: 'boolean' }, search: { type: 'string', description: 'Only devices whose name, IP, OS, user or tag contains this' } } },
        async handler(ctx, a, call2) {
          call2.detail = 'devices';
          const q = String(a.search || '').toLowerCase();
          return (await devices(ctx, { fresh: true })).filter((d) => (!a.online_only || d.online) && (!q || [d.name, d.fqdn, d.os, d.user, ...d.tags, ...d.addresses].join(' ').toLowerCase().includes(q)))
            .map((d) => ({ id: d.id, name: d.name, ip: d.ip, os: d.os, online: d.online, lastSeen: d.lastSeen, tags: d.tags, user: d.user, authorized: d.authorized, keyExpiry: d.keyExpiry, updateAvailable: d.updateAvailable }));
        } },
      { name: 'tailscale_device', perm: 'read', description: 'All details of one tailnet device (by name, IP or id), including routes and addresses.',
        inputSchema: { properties: { device: { type: 'string' } }, required: ['device'] },
        async handler(ctx, a, call2) { call2.detail = 'device ' + a.device; return find(await devices(ctx, { fresh: true }), a.device); } },
      { name: 'tailscale_reachable', perm: 'read',
        description: 'Check whether webdesk itself can open a TCP connection to a tailnet device (default: SSH 22, RDP 3389 and VNC 5900, or one port you give). If nothing is reachable, the webdesk server is probably not on the tailnet.',
        inputSchema: { properties: { device: { type: 'string' }, port: { type: 'number' } }, required: ['device'] },
        async handler(ctx, a, call2) {
          const d = find(await devices(ctx), a.device);
          call2.detail = `reachable ${d.name}${a.port ? ':' + a.port : ''}`;
          const port = Number(a.port);
          return { device: d.name, ip: d.ip, reachable: await check(d, port > 0 && port < 65536 ? { [port]: port } : PORTS) };
        } },
      { name: 'tailscale_policy', perm: 'read', description: 'Read the tailnet access policy (ACLs, groups, tag owners, SSH rules) as JSON.',
        inputSchema: { properties: {} },
        async handler(ctx, a, call2) { call2.detail = 'policy'; return call(ctx.upstream.config, ctx.secrets, 'GET', `/tailnet/${tailnet(ctx.upstream.config)}/acl`); } },
      { name: 'tailscale_authorize_device', perm: 'exec',
        description: 'Approve (authorized: true) or block (false) a device in a tailnet that requires device approval. Owners and managers of the connection only; needs a token with device write access.',
        inputSchema: { properties: { device: { type: 'string' }, authorized: { type: 'boolean' } }, required: ['device', 'authorized'] },
        async handler(ctx, a, call2) {
          if (!['owner', 'manage'].includes(ctx.access)) throw err('Only the owner or a manager of this connection can approve devices.', 403);
          const d = find(await devices(ctx, { fresh: true }), a.device);
          call2.detail = `${a.authorized ? 'approve' : 'block'} ${d.name}`;
          await call(ctx.upstream.config, ctx.secrets, 'POST', `/device/${encodeURIComponent(d.id)}/authorized`, { authorized: !!a.authorized });
          cache.delete(ctx.upstream.id);
          return `${d.name} is now ${a.authorized ? 'approved' : 'blocked'}.`;
        } },
    ],
  });
}
