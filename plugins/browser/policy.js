// URL policy for the browser plugin: which addresses agents and the address bar may open, and
// which requests the page itself may make (enforced on the network through Fetch interception).
// Pure functions plus a small DNS cache; no gateway imports so it can be unit-tested alone.
import dns from 'node:dns';
import net from 'node:net';

// ---------------- IP classification ----------------
function v4Private(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((x) => !(x >= 0 && x <= 255))) return false;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || a >= 224 // this-net, RFC1918, loopback, multicast/reserved
    || (a === 100 && b >= 64 && b <= 127)              // CGNAT (incl. Alibaba metadata 100.100.100.200)
    || (a === 169 && b === 254)                        // link-local, cloud metadata 169.254.169.254
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 192 && b === 0 && p[2] === 0) || (a === 198 && (b === 18 || b === 19));
}
function v6Groups(ip) {
  let s = ip.toLowerCase();
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4) { const q = v4[1].split('.').map(Number); s = s.slice(0, -v4[1].length) + ((q[0] << 8) | q[1]).toString(16) + ':' + ((q[2] << 8) | q[3]).toString(16); }
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [], t = tail !== undefined ? (tail ? tail.split(':') : []) : null;
  const g = t ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  return g.length === 8 ? g.map((x) => parseInt(x, 16) || 0) : null;
}
function v6Private(ip) {
  const g = v6Groups(ip);
  if (!g) return true; // unparseable: be safe
  const embedded = () => `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
  if (g.slice(0, 7).every((x) => x === 0)) return g[7] <= 1 || v4Private(embedded()); // ::, ::1, ::a.b.c.d
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return v4Private(embedded()); // ::ffff:a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b) return v4Private(embedded()); // NAT64
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00 // ULA (fd00:ec2::254), link-local, multicast
    || (g[0] === 0x2002 && v4Private(`${g[1] >> 8}.${g[1] & 255}.${g[2] >> 8}.${g[2] & 255}`)); // 6to4
}
export function isPrivateIp(ip) {
  const v = net.isIP(ip);
  return v === 4 ? v4Private(ip) : v === 6 ? v6Private(ip) : false;
}

const bare = (host) => String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');

// Private by name alone: IP literals in private ranges, localhost, metadata names, single-label hosts.
export function isPrivateHost(host) {
  const h = bare(host);
  if (!h) return true;
  if (net.isIP(h)) return isPrivateIp(h);
  return h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')
    || h === 'metadata' || h.endsWith('.home.arpa') || !h.includes('.');
}

// Hostname → does it resolve to a private address? Cached for a minute. A failed lookup counts as
// private and is not cached (fail closed: a name that resolves only for Chromium could be a rebinding trick).
const dnsCache = new Map();
export async function resolvesPrivate(host, lookup = dns.promises.lookup) {
  const h = bare(host);
  if (net.isIP(h)) return isPrivateIp(h);
  const hit = dnsCache.get(h);
  if (hit && hit.at > Date.now() - 60_000) return hit.v;
  let v;
  try { v = (await lookup(h, { all: true, verbatim: true })).some((a) => isPrivateIp(a.address)); } catch { return true; }
  if (dnsCache.size > 2000) dnsCache.clear();
  dnsCache.set(h, { v, at: Date.now() });
  return v;
}

// ---------------- allowlist ----------------
// "example.com", "*.example.com", ".example.com", "https://example.com/path" → "example.com" (subdomains included).
export function parseAllowlist(text) {
  return [...new Set(String(text || '').split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean).map((x) => {
    try { if (/^[a-z][a-z0-9+.-]*:\/\//.test(x)) x = new URL(x).hostname; } catch {}
    return x.replace(/^\*?\./, '').replace(/[/:].*$/, '').replace(/\.$/, '');
  }).filter(Boolean))];
}
export function hostAllowed(host, list) {
  if (!list?.length) return true;
  const h = bare(host);
  return list.some((d) => h === d || h.endsWith('.' + d));
}

// ---------------- the policy ----------------
const BLOCKED_SCHEMES = /^(file|chrome|chrome-untrusted|chrome-extension|devtools|view-source|javascript|filesystem|about):$/;
const defaultPort = (u) => u.port || (u.protocol === 'https:' ? '443' : u.protocol === 'http:' ? '80' : '');

// Address-bar input: add https:// to bare host names.
export function normalizeInput(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^:/]+:\d+(\/|$)/.test(s)) return s; // has a scheme (but not host:port)
  return (/^(localhost|\d+\.\d+\.\d+\.\d+|\[[0-9a-f:]+\])(:\d+)?(\/|$)/i.test(s) ? 'http://' : 'https://') + s;
}

// Check a URL a person or agent wants to open. Throws an Error with a user-facing message; returns the URL.
//   opts: allowPrivate, allowlist ([] = any), self: { origins:[...], port }, agent (apply allowlist), allowData
export function checkUrl(raw, opts = {}) {
  let u;
  try { u = new URL(String(raw ?? '').trim()); } catch { throw new Error(`"${String(raw).slice(0, 200)}" is not a valid URL.`); }
  if (u.protocol === 'data:' && opts.allowData) return u.href;
  if (u.href === 'about:blank' && opts.allowBlank) return u.href;
  if (BLOCKED_SCHEMES.test(u.protocol) || (u.protocol !== 'http:' && u.protocol !== 'https:')) throw new Error(`Only http and https pages may be opened (not ${u.protocol}).`);
  if (u.username || u.password) throw new Error('URLs with embedded credentials are not allowed.');
  const why = netVerdict(u, opts);
  if (why) throw new Error(why);
  if (opts.agent && !hostAllowed(u.hostname, opts.allowlist)) throw new Error(`Agents may only open these domains: ${opts.allowlist.join(', ')}.`);
  return u.href;
}

// The checks that also apply to every request the page makes. Returns a reason string or ''.
export function netVerdict(u, { allowPrivate, self } = {}) {
  if (isSelf(u, self)) return 'The webdesk gateway itself cannot be opened in the browser.';
  if (!allowPrivate && isPrivateHost(u.hostname)) return `${bare(u.hostname)} is on a private network. Turn on "Allow private network" for this browser to open it.`;
  return '';
}
export function isSelf(u, self = {}) {
  if ((self.origins || []).includes(u.origin)) return true;
  return !!self.port && String(defaultPort(u)) === String(self.port) && isPrivateHost(u.hostname);
}
