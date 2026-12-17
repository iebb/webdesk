// Cloudflare plugin (off by default; turn it on under Admin → Plugins).
//
// 1. Cloudflare Access sign-in. When webdesk sits behind Access, every request carries a signed
//    Cf-Access-Jwt-Assertion. We verify it (RS256 against the team's published keys, audience tag,
//    issuer, expiry) and offer "Continue with Cloudflare Access". Users link their Access identity once
//    under Settings → Account; it never creates accounts on its own.
// 2. Agent tools on the Cloudflare API with an admin-provided API token: zones, DNS records (list,
//    create/update, delete), cache purge and tunnel status. Read tools need the "read" permission,
//    changes need "exec" (so the assistant asks before running them). Admins only unless allowed.
import crypto from 'node:crypto';

const API = 'https://api.cloudflare.com/client/v4';
const TEAM = /^[a-z0-9][a-z0-9-]{0,62}\.cloudflareaccess\.com$/;
const b64 = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

// ---------- Access JWT ----------
const certCache = new Map(); // team -> { at, keys }
async function teamKeys(team, fetchFn = fetch) {
  const hit = certCache.get(team);
  if (hit && Date.now() - hit.at < 3_600_000) return hit.keys;
  const r = await fetchFn(`https://${team}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`Access certs: HTTP ${r.status}`);
  const keys = (await r.json()).keys || [];
  certCache.set(team, { at: Date.now(), keys });
  return keys;
}
/** Verify a Cloudflare Access JWT. Returns its claims, or throws. */
export async function verifyAccessJwt(token, { team, aud, getKeys = teamKeys, now = Date.now() }) {
  if (!TEAM.test(team || '') || !aud) throw new Error('Cloudflare Access is not configured');
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || token.length > 16384) throw new Error('malformed token');
  const head = JSON.parse(b64(parts[0]).toString('utf8')), claims = JSON.parse(b64(parts[1]).toString('utf8'));
  if (head.alg !== 'RS256') throw new Error('unexpected algorithm');
  const jwk = (await getKeys(team)).find((k) => k.kid === head.kid && k.kty === 'RSA');
  if (!jwk) throw new Error('unknown signing key');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey({ key: jwk, format: 'jwk' }), b64(parts[2]));
  if (!ok) throw new Error('bad signature');
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!auds.includes(aud)) throw new Error('wrong audience');
  if (claims.iss !== `https://${team}`) throw new Error('wrong issuer');
  const t = Math.floor(now / 1000);
  if (!(claims.exp > t) || (claims.nbf && claims.nbf > t + 60)) throw new Error('expired');
  return claims;
}

export default function setup(webdesk) {
  webdesk.settings([
    { key: 'teamDomain', label: 'Access team domain (e.g. myteam.cloudflareaccess.com), for sign-in', type: 'text', default: '' },
    { key: 'aud', label: 'Access application audience (AUD) tag', type: 'text', default: '' },
    { key: 'apiToken', label: 'API token for agent tools (Zone:Read, DNS:Edit, Cache Purge, Tunnel:Read as needed)', type: 'password', secret: true },
    { key: 'accountId', label: 'Account ID (for tunnels)', type: 'text', default: '' },
    { key: 'allowUsers', label: 'Let non-admin users use the Cloudflare agent tools', type: 'checkbox', default: false },
  ]);
  const cfg = () => webdesk.getSettings();

  webdesk.signin({
    id: 'access', label: 'Cloudflare Access',
    async detect(req) {
      const c = cfg(), token = req.headers['cf-access-jwt-assertion'];
      if (!token || !c.teamDomain || !c.aud) return null;
      try { const claims = await verifyAccessJwt(token, { team: String(c.teamDomain).trim().toLowerCase(), aud: String(c.aud).trim() }); return { subject: claims.sub || claims.email, label: claims.email || claims.sub }; }
      catch (e) { webdesk.log('Access token refused:', e.message); return null; }
    },
  });

  // ---------- Cloudflare API ----------
  async function cf(method, path, body) {
    const token = cfg().apiToken;
    if (!token) throw new Error('No Cloudflare API token is set. An admin can add one under Admin → Plugins → Cloudflare.');
    const r = await fetch(API + path, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.success === false) throw new Error(`Cloudflare API: ${(j.errors || []).map((e) => e.message).join('; ') || 'HTTP ' + r.status}`);
    return j.result;
  }
  const zoneId = async (z) => {
    z = String(z || '').trim(); if (/^[0-9a-f]{32}$/.test(z)) return z;
    const [hit] = await cf('GET', `/zones?name=${encodeURIComponent(z)}`);
    if (!hit) throw new Error(`No zone named ${z} in this account`);
    return hit.id;
  };
  const tool = (def) => webdesk.tool({ ...def, async handler(c, a, call) {
    if (c.role !== 'admin' && !cfg().allowUsers) throw new Error('The Cloudflare tools are limited to admins on this gateway.');
    call.detail = `${def.name} ${a.zone || ''} ${a.name || ''}`.trim();
    return def.run(a);
  } });
  const ZONE = { zone: { type: 'string', description: 'Zone name (example.com) or zone id' } };

  tool({ name: 'cf_zones', perm: 'read', description: 'List the Cloudflare zones (domains) the API token can see, with status and plan.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => (await cf('GET', '/zones?per_page=50')).map((z) => ({ id: z.id, name: z.name, status: z.status, plan: z.plan?.name, paused: z.paused })) });
  tool({ name: 'cf_dns_records', perm: 'read', description: 'List DNS records of a Cloudflare zone, optionally filtered by name or type.',
    inputSchema: { type: 'object', properties: { ...ZONE, name: { type: 'string' }, type: { type: 'string' } }, required: ['zone'] },
    run: async (a) => (await cf('GET', `/zones/${await zoneId(a.zone)}/dns_records?per_page=200${a.name ? '&name=' + encodeURIComponent(a.name) : ''}${a.type ? '&type=' + encodeURIComponent(a.type) : ''}`))
      .map((r) => ({ id: r.id, type: r.type, name: r.name, content: r.content, proxied: r.proxied, ttl: r.ttl })) });
  tool({ name: 'cf_dns_set', perm: 'exec', description: 'Create a DNS record, or update the one with the same type and name. Proxied defaults to the existing value (or true for A/AAAA/CNAME).',
    inputSchema: { type: 'object', properties: { ...ZONE, type: { type: 'string', description: 'A, AAAA, CNAME, TXT, MX, …' }, name: { type: 'string' }, content: { type: 'string' }, proxied: { type: 'boolean' }, ttl: { type: 'number', description: '1 = automatic' } }, required: ['zone', 'type', 'name', 'content'] },
    async run(a) {
      const z = await zoneId(a.zone), type = String(a.type).toUpperCase();
      const [cur] = await cf('GET', `/zones/${z}/dns_records?type=${encodeURIComponent(type)}&name=${encodeURIComponent(a.name)}`);
      const rec = { type, name: a.name, content: a.content, ttl: Number(a.ttl) || cur?.ttl || 1, proxied: a.proxied ?? cur?.proxied ?? ['A', 'AAAA', 'CNAME'].includes(type) };
      const r = cur ? await cf('PUT', `/zones/${z}/dns_records/${cur.id}`, rec) : await cf('POST', `/zones/${z}/dns_records`, rec);
      return { [cur ? 'updated' : 'created']: { id: r.id, type: r.type, name: r.name, content: r.content, proxied: r.proxied } };
    } });
  tool({ name: 'cf_dns_delete', perm: 'exec', description: 'Delete one DNS record by id (get ids from cf_dns_records).',
    inputSchema: { type: 'object', properties: { ...ZONE, id: { type: 'string' } }, required: ['zone', 'id'] },
    run: async (a) => { await cf('DELETE', `/zones/${await zoneId(a.zone)}/dns_records/${encodeURIComponent(a.id)}`); return 'Deleted.'; } });
  tool({ name: 'cf_purge_cache', perm: 'exec', description: 'Purge the Cloudflare cache of a zone: specific URLs (preferred), or everything.',
    inputSchema: { type: 'object', properties: { ...ZONE, urls: { type: 'array', items: { type: 'string' } }, everything: { type: 'boolean' } }, required: ['zone'] },
    async run(a) {
      if (!a.everything && !(a.urls || []).length) throw new Error('Give urls, or everything: true');
      await cf('POST', `/zones/${await zoneId(a.zone)}/purge_cache`, a.everything ? { purge_everything: true } : { files: a.urls.slice(0, 30) });
      return a.everything ? 'Purged everything.' : `Purged ${Math.min(30, a.urls.length)} URL(s).`;
    } });
  tool({ name: 'cf_tunnels', perm: 'read', description: 'List Cloudflare Tunnels in the account with their status and connections.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      const acct = String(cfg().accountId || '').trim();
      if (!/^[0-9a-f]{32}$/.test(acct)) throw new Error('Set the Cloudflare account ID under Admin → Plugins → Cloudflare.');
      return (await cf('GET', `/accounts/${acct}/cfd_tunnel?is_deleted=false&per_page=50`)).map((x) => ({ id: x.id, name: x.name, status: x.status, connections: (x.connections || []).map((c) => c.colo_name), created: x.created_at }));
    } });
}
