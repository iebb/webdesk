// Network policy: what pages may reach.
import { opts } from './config.js';
import { hostAllowed, netVerdict, resolvesPrivate } from './policy.js';

// Every request of every tab, frame and worker passes here before it leaves the browser.
export async function guard(b, s, tab) {
  s.on('Fetch.requestPaused', async (p) => {
    let why = '';
    try {
      const u = new URL(p.request.url);
      if (/^(file|chrome|chrome-untrusted|devtools|view-source):$/.test(u.protocol)) why = `${u.protocol} URLs are blocked.`;
      else if (u.protocol === 'http:' || u.protocol === 'https:') {
        const o = opts(b.cfg);
        why = netVerdict(u, o);
        if (!why && !o.allowPrivate && await resolvesPrivate(u.hostname)) why = `${u.hostname} resolves to a private address. Turn on "Allow private network" to open it.`;
        if (!why && tab && p.resourceType === 'Document' && p.frameId === tab.targetId && b.lastActor === 'agent' && !hostAllowed(u.hostname, o.allowlist))
          why = `Agents may only open these domains: ${o.allowlist.join(', ')}.`;
      }
    } catch { why = 'Invalid URL.'; }
    if (!why) return s.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
    s.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }).catch(() => {});
    if (p.resourceType === 'Document') { b.lastBlocked = why; b.broadcast({ t: 'blocked', message: why }); }
  });
  await s.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }).catch((e) => { if (tab) throw e; });
}
