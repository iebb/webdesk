// Checks on API server addresses that users enter.
import dns from 'node:dns/promises';
import net from 'node:net';

// User-supplied API servers must be https (they receive the user's key and prompts); admins may use http.
export function checkUrl(u, allowHttp) {
  if (!u) return '';
  let x; try { x = new URL(String(u).trim()); } catch { throw Object.assign(new Error('The API server must be a URL.'), { status: 400 }); }
  const httpOk = allowHttp || process.env.WEBDESK_ALLOW_HTTP_BASEURL === '1';
  if (!(x.protocol === 'https:' || (httpOk && x.protocol === 'http:')) || x.username || x.password || x.search || x.hash || String(u).includes('#')) throw Object.assign(new Error('The API server must be an https:// URL without credentials, query or fragment.'), { status: 400 });
  return x.href.replace(/\/$/, '');
}
// A user's own API server must be on the public internet: otherwise the gateway would make requests
// into its own network on that user's behalf (SSRF). Checked again before every turn (DNS can change).
const PRIVATE_V4 = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]];
const v4num = (a) => a.split('.').reduce((n, x) => n * 256 + Number(x), 0);
export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) return PRIVATE_V4.some(([b, bits]) => Math.floor(v4num(ip) / 2 ** (32 - bits)) === Math.floor(v4num(b) / 2 ** (32 - bits)));
  const x = ip.toLowerCase();
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x); if (m) return isPrivateIp(m[1]);
  return x === '::' || x === '::1' || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || /^ff/.test(x);
}
export async function assertPublicHost(u) {
  if (!u || process.env.WEBDESK_ALLOW_PRIVATE_BASEURL === '1') return;
  const host = new URL(u).hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => []);
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw Object.assign(new Error('The API server must be a public internet address.'), { status: 400 });
}
