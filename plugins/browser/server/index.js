// Browser plugin: a headless Chromium per connection that people watch and drive live, and that
// AI agents control through webdesk's MCP tools, in the same tab, so the user can watch the agent work.
//
// One upstream = one browser profile. mode 'local' spawns Chromium on the gateway (through
// browser-run.sh, as its own sandbox user via sudo in the container, DevTools over a pipe); mode 'cdp'
// connects to an existing DevTools endpoint (browserless, a remote Chrome). One browser per
// upstream, reused by every viewer and tool call, shut down after 15 minutes without either.
//
// Security: every request the page makes (all tabs, iframes, workers) passes Fetch interception:
// the gateway's own origin is always refused, private/loopback/metadata addresses unless "Allow
// private network" is on. Agents' main-frame navigations also honour the domain allowlist.
//
// Browser <-> gateway on /ws/session/<upstream>/browser
//   gateway -> browser: binary = one JPEG screencast frame
//     JSON {t:'state', url, title, loading, canGoBack, canGoForward, tabs:[{id,title,url,active}]}
//          {t:'blocked', message} | {t:'notice', text} | {t:'agent', text} | {t:'clipboard', text} | {t:'error', message}
//   browser -> gateway JSON:
//     {t:'mouse', type: mouseMoved|mousePressed|mouseReleased|mouseWheel, x, y (0..1 of the frame), button, buttons, clickCount, modifiers, dx, dy}
//     {t:'key', type: keyDown|keyUp, key, code, keyCode, text, modifiers, location, repeat}
//     {t:'text', text}  (typed/IME/pasted text → Input.insertText)    {t:'resize', w, h} (CSS px)
//     {t:'nav', op: back|forward|reload|stop|go, url}   {t:'tab', id}   {t:'copy'}
import { spawn } from 'node:child_process';
import * as sandbox from '#server/services/sandbox.js';
import { Browser } from './browser.js';
import { ROOT, RUNNER, SELF_ORIGINS, browsers, clamp, opts, useSettings } from './config.js';
import { sizeOf } from './keys.js';
import { isPrivateHost, normalizeInput } from './policy.js';
import { getBrowser } from './pool.js';
import { tools } from './tools.js';

const adapter = {
  kind: 'browser',
  icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9S14.5 18.4 12 21M12 3c-2.5 2.6-3.7 5.6-3.7 9s1.2 6.4 3.7 9",
  category: 'browser', monogram: 'WEB', order: 70, single: true,
  label: 'Browser',
  description: 'A headless Chromium you can watch and drive live, and let AI agents control.',
  tools,
  actions: { desktop: { viewer: 'viewer.js', label: 'Browser', icon: 'monitor' } },
  fields: [
    { key: 'mode', label: 'Where the browser runs', type: 'select', default: 'local', options: [{ value: 'local', label: 'On this webdesk server (headless Chromium)' }, { value: 'cdp', label: 'Existing DevTools endpoint (browserless, remote Chrome)' }] },
    { key: 'cdpUrl', label: 'DevTools URL (cdp mode): ws://…/devtools/browser/…, wss://… or http://host:9222', type: 'password', secret: true },
    { key: 'startUrl', label: 'Start page', type: 'text' },
    { key: 'width', label: 'Viewport width', type: 'number', default: 1280 },
    { key: 'height', label: 'Viewport height', type: 'number', default: 800 },
    { key: 'allowAgents', label: 'Allow AI agents to control this browser (MCP)', type: 'checkbox', default: true },
    { key: 'allowlist', label: 'Domains agents may open (one per line, subdomains included; blank = any)', type: 'textarea' },
    { key: 'allowEval', label: 'Allow JavaScript evaluation by agents', type: 'checkbox', default: false },
    { key: 'allowPrivate', label: 'Allow private network (localhost, LAN, 169.254.x / cloud metadata)', type: 'checkbox', default: false },
  ],
  async listDevices(ctx) {
    const c = ctx.upstream.config, b = browsers.get(ctx.upstream.id);
    let name = 'Browser';
    try { if (b?.active?.url && /^https?:/.test(b.active.url)) name = new URL(b.active.url).hostname; else if (c.startUrl) name = new URL(normalizeInput(c.startUrl)).hostname; } catch {}
    return [{ id: 'browser', name, platform: c.mode === 'cdp' ? 'Chrome (remote)' : 'Chromium', online: true, actions: ['desktop'] }];
  },
  async viewerConfig(ctx) { return { publicMode: ctx.session.publicMode, viewport: sizeOf(ctx.upstream.config) }; },
  async wsSession(ctx, ws, { query }) {
    const send = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
    const o = query.get('origin');
    // Without WEBREMOTE_PUBLIC_URL (development) the viewer tells us the gateway's origin; never trust it in production.
    try { if (o && !process.env.WEBREMOTE_PUBLIC_URL && SELF_ORIGINS.size < 20) { const u = new URL(o); if (/^https?:$/.test(u.protocol)) SELF_ORIGINS.add(u.origin); } } catch {}
    let b;
    try { b = await getBrowser(ctx); } catch (e) { send({ t: 'error', message: e.message }); if (ws.readyState <= 1) ws.close(1000); return; }
    if (ws.readyState !== 1) return;
    await b.addViewer(ws, ctx, query);
  },
};

export default function setup(webdesk) {
  webdesk.settings([
    { key: 'adminsOnlyLocal', label: 'Only admins may run browsers on this server (local mode)', type: 'checkbox' },
    { key: 'maxLocal', label: 'Most local browsers running at once', type: 'number' },
  ]);
  useSettings(() => { const v = webdesk.getSettings(); return { adminsOnlyLocal: !!v.adminsOnlyLocal, maxLocal: clamp(v.maxLocal, 1, 50, 4) }; });
  webdesk.protocol(adapter);
  webdesk.on('upstream.delete', (e) => {
    const id = String(e.upstream?.id || '').replace(/[^A-Za-z0-9_-]/g, '');
    if (!id || e.upstream?.kind !== 'browser') return;
    const b = browsers.get(id);
    Promise.resolve(b?.close('This browser was deleted.')).then(() => {
      const env = { PATH: process.env.PATH, WEBDESK_WS_ROOT: ROOT };
      const p = sandbox.enabled() ? sandbox.wipeBrowser(id) : spawn('sh', [RUNNER, 'wipe', id], { env, stdio: 'ignore' });
      p?.on('error', () => {});
    });
  }, { always: true });
  webdesk.onTurnOff(() => Promise.all([...browsers.values()].map((b) => b.close('The browser plugin was turned off.'))));
  webdesk.on('upstream.update', (e) => { const b = browsers.get(e.upstream?.id); if (b) b.touch(); });
}

// For tests and the /tmp harness.
export const _internals = { browsers, Browser, opts, isPrivateHost, adapter };
