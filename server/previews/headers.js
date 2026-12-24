// What changes in the headers between the browser and a previewed app. The app should see an ordinary local
// visitor (its own host name, no trace of webdesk or of proxies in front of it), and the browser should see an
// app that lives at the preview's address. Pages themselves are passed on unchanged.
//   v: { target: { origin, host }, origin: the preview's origin, frame: shown inside webdesk, shared: on a shared computer }

export const COOKIES = { tab: 'wdp', frame: 'wdpf' }; // webdesk's own, with __Host- in front on https
const OURS = /^(?:__Host-)?(?:wdpf?|wr|wrdev)$|^CF_/; // and Cloudflare Access's: the app must never get them
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);
// Added by proxies in front of webdesk. Some hold proof of who the user is.
const PROXY = /^(?:x-forwarded-|forwarded$|x-real-ip$|via$|cf-|cdn-loop$|true-client-ip$|x-auth-request-|x-authentik-|x-pomerium-|x-goog-|x-amzn-|x-ms-client-principal|remote-(?:user|email|groups|name)$)/;
const hopsOf = (h) => new Set([...HOP, ...String(h.connection || '').toLowerCase().split(',').map((x) => x.trim())]);

export function toApp(headers, { target, origin }) {
  const out = {}, hops = hopsOf(headers);
  for (const [k, v] of Object.entries(headers)) if (!hops.has(k) && !PROXY.test(k)) out[k] = v;
  out.host = target.host;
  if (out.origin === origin) out.origin = target.origin;
  if (out.referer) { if (out.referer === origin || out.referer.startsWith(origin + '/')) out.referer = target.origin + out.referer.slice(origin.length); }
  if (out.cookie) {
    out.cookie = out.cookie.split(/;\s*/).filter((c) => c && !OURS.test(c.split('=')[0].trim())).join('; ');
    if (!out.cookie) delete out.cookie;
  }
  return out;
}

/** An address the app gave for itself -> the same page at the preview's address. Others stay as they are. */
export function publicUrl(value, { target, origin }) {
  const m = /^(?:https?:)?\/\/([^/?#]*)(.*)$/is.exec(value);
  if (!m) return value;
  const host = m[1].toLowerCase(), port = /:\d+$/.exec(target.host)?.[0] || '';
  const mine = target.loopback ? ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].map((h) => h + port) : [target.host];
  return mine.includes(host) ? origin + (m[2].startsWith('/') ? '' : '/') + m[2] : value;
}

/** A cookie from the app, for the preview's own address only. Inside webdesk it must be marked for use in a frame. */
export function cookie(value, { origin, frame, shared }) {
  const [pair, ...attrs] = String(value).split(';').map((x) => x.trim());
  if (OURS.test(pair.split('=')[0].trim())) return null;
  const drop = [/^domain(=|$)/i];
  if (frame) drop.push(/^(samesite|secure|partitioned)(=|$)/i);
  if (shared) drop.push(/^(max-age|expires)(=|$)/i); // gone with the browser; but keep one that deletes a cookie
  const deletes = attrs.some((a) => /^max-age=(0|-\d+)$/i.test(a) || (/^expires=/i.test(a) && Date.parse(a.slice(8)) < Date.now()));
  const kept = attrs.filter((a) => a && !drop.some((re) => re.test(a)) && !(origin.startsWith('http:') && !frame && /^secure$/i.test(a)));
  return [pair, ...kept, ...(deletes && shared ? ['Max-Age=0'] : []), ...(frame ? ['SameSite=None', 'Secure', 'Partitioned'] : [])].join('; ');
}

const noAncestors = (csp) => String(csp).split(',').map((p) => p.split(';').filter((d) => !/^\s*frame-ancestors(\s|$)/i.test(d)).join(';')).filter((p) => p.trim()).join(',');
export function toBrowser(headers, v) {
  const out = {}, hops = hopsOf(headers);
  for (const [k, val] of Object.entries(headers)) {
    // Not the app's to decide: these reach beyond its own address (all of the domain's cookies, every subdomain).
    if (hops.has(k) || ['strict-transport-security', 'clear-site-data', 'alt-svc'].includes(k)) continue;
    if (v.frame && k === 'x-frame-options') continue;
    out[k] = val;
  }
  if (v.frame) for (const k of ['content-security-policy', 'content-security-policy-report-only']) if (out[k]) { out[k] = noAncestors(out[k]); if (!out[k]) delete out[k]; }
  for (const k of ['location', 'content-location']) if (out[k]) out[k] = publicUrl(out[k], v);
  if (out.refresh) out.refresh = out.refresh.replace(/(url=['"]?)(.*?)(['"]?)$/i, (m, a, u, b) => a + publicUrl(u, v) + b);
  if (out['access-control-allow-origin'] === v.target.origin) out['access-control-allow-origin'] = v.origin;
  if (out['set-cookie']) { out['set-cookie'] = [].concat(out['set-cookie']).map((c) => cookie(c, v)).filter(Boolean); if (!out['set-cookie'].length) delete out['set-cookie']; }
  out['origin-agent-cluster'] = '?1'; // kept in a process of its own, even next to webdesk on the same domain
  if (v.shared) out['cache-control'] = 'no-store';
  return out;
}
