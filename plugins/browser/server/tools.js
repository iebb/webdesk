// Agent (MCP) tools.
import { clamp, opts, sleep } from './config.js';
import { parseKey } from './keys.js';
import { checkUrl, hostAllowed, normalizeInput, resolvesPrivate } from './policy.js';
import { getBrowser } from './pool.js';
import { collectSnapshot } from './snapshot.js';

async function agentBrowser(ctx, call, detail) {
  if (ctx.upstream.config.allowAgents === false) throw new Error(`Agent control is turned off for the browser "${ctx.upstream.name}". Turn on "Allow AI agents" in its connection settings.`);
  call.detail = detail;
  const b = await getBrowser(ctx);
  b.lastActor = 'agent'; b.dialogs = []; b.lastBlocked = '';
  b.broadcast({ t: 'agent', text: detail });
  return b;
}
async function page(b) {
  const tab = b.active;
  const v = await b.evalIn(tab, '({ url: location.href, title: document.title })', { timeout: 5000 }).catch(() => null);
  if (v) { tab.url = v.url; tab.title = v.title; }
  return { url: tab.url, title: tab.title };
}
// After an agent's action, a main-frame page outside the allowlist (e.g. served from cache, so the
// network filter never saw it) is left immediately.
async function enforceAllowlist(b) {
  if (b.lastBlocked) {
    const why = b.lastBlocked; b.lastBlocked = '';
    await b.settle(b.active, 3000);
    if (/^chrome-error:/.test((await page(b)).url)) { await b.history(b.active, -1).catch(() => {}); await b.settle(b.active, 5000); }
    throw new Error(`Blocked: ${why} The browser stayed on the previous page.`);
  }
  const list = opts(b.cfg).allowlist, tab = b.active;
  if (!list.length || !tab) return;
  await page(b);
  let host = '';
  try { const u = new URL(tab.url); if (!/^https?:$/.test(u.protocol)) return; host = u.hostname; } catch { return; }
  if (hostAllowed(host, list)) return;
  await b.history(tab, -1).catch(() => {});
  await b.settle(tab, 5000);
  try { const u = new URL((await page(b)).url); if (/^https?:$/.test(u.protocol) && !hostAllowed(u.hostname, list)) await b.navigate(tab, 'about:blank'); } catch {}
  throw new Error(`That led to ${host}, outside the domains agents may open (${list.join(', ')}). The browser went back.`);
}
const result = async (b, o) => { await enforceAllowlist(b); const r = { ...o, ...(await page(b)) }; return b.dialogs.length ? { ...r, dialogs: b.dialogs } : r; };
const locArgs = { ref: { type: 'number', description: 'Element ref from browser_snapshot' }, selector: { type: 'string', description: 'CSS selector (alternative to ref)' } };

async function needExec(ctx, what) {
  if (!ctx.session.viaAgent) return;
  const agents = await import('#server/agents/agents.js');
  const t = agents.listTokens(ctx.session.user).find((x) => x.id === ctx.session.viaAgent);
  if (!t?.perms.includes('exec')) throw new Error(`${what} needs the "exec" permission on this token.`);
}

export const tools = [
  { name: 'browser_navigate', perm: 'exec',
    description: 'Open a URL (http/https) in the shared browser tab and wait for it to load. The user can watch live. Then use browser_snapshot to read the page.',
    inputSchema: { properties: { url: { type: 'string' } }, required: ['url'] },
    async handler(ctx, a, call) {
      const url = checkUrl(normalizeInput(a.url), { ...opts(ctx.upstream.config), agent: true });
      const b = await agentBrowser(ctx, call, 'navigate ' + url.slice(0, 300));
      if (!opts(b.cfg).allowPrivate && await resolvesPrivate(new URL(url).hostname)) throw new Error(`${new URL(url).hostname} resolves to a private address; "Allow private network" is off for this browser.`);
      return b.run(async () => { await b.navigate(b.active, url); return result(b, { loading: b.active.loading }); });
    } },
  { name: 'browser_snapshot', perm: 'read',
    description: 'Read the current page: title, URL and a compact outline of visible text and interactive elements. Interactive elements have numbered refs like [3] to use with browser_click / browser_type. Refs change after each snapshot.',
    inputSchema: { properties: {} },
    async handler(ctx, a, call) {
      const b = await agentBrowser(ctx, call, 'snapshot');
      return b.run(async () => {
        const r = await b.evalIn(b.active, `(${collectSnapshot})(20000)`);
        return `Title: ${r.title}\nURL: ${r.url}\nViewport ${r.viewport.width}x${r.viewport.height}, scrolled ${r.viewport.scrollY}/${r.viewport.scrollHeight}px, ${r.refs} interactive element(s)${r.truncated ? ' (outline truncated; scroll and snapshot again for more)' : ''}\n\n${r.text}`;
      });
    } },
  { name: 'browser_click', perm: 'exec',
    description: 'Click an element by ref (from browser_snapshot) or CSS selector, or click viewport coordinates x,y (CSS pixels). Uses real mouse events.',
    inputSchema: { properties: { ...locArgs, x: { type: 'number' }, y: { type: 'number' } } },
    async handler(ctx, a, call) {
      const what = a.ref != null ? `[${a.ref}]` : a.selector ? a.selector : `${a.x},${a.y}`;
      const b = await agentBrowser(ctx, call, 'click ' + String(what).slice(0, 200));
      return b.run(async () => {
        const tab = b.active;
        let x = Number(a.x), y = Number(a.y), info = {};
        if (a.ref != null || a.selector) { info = await b.locate(tab, a); x = info.x; y = info.y; }
        else if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Give ref, selector, or x and y.');
        await b.mouseClick(tab, x, y);
        await b.settle(b.active);
        return result(b, { clicked: info.desc || `${Math.round(x)},${Math.round(y)}`, ...(info.covered ? { warning: 'Another element covered this one; the click may have hit that instead.' } : {}) });
      });
    } },
  { name: 'browser_type', perm: 'exec',
    description: 'Type text into an input, textarea or editable element (by ref or selector). Replaces the current value unless clear=false. submit=true presses Enter afterwards.',
    inputSchema: { properties: { ...locArgs, text: { type: 'string' }, submit: { type: 'boolean' }, clear: { type: 'boolean', description: 'Default true' } }, required: ['text'] },
    async handler(ctx, a, call) {
      const text = String(a.text ?? '');
      if (text.length > 20_000) throw new Error('text is over 20,000 characters.');
      const b = await agentBrowser(ctx, call, `type ${text.length} chars into ${a.ref != null ? '[' + a.ref + ']' : a.selector || '?'}${a.submit ? ' + Enter' : ''}`);
      return b.run(async () => {
        const tab = b.active;
        const info = await b.locate(tab, a, a.clear === false ? 'focus' : 'clear');
        if (!info.editable) { await b.mouseClick(tab, info.x, info.y); }
        if (text) await tab.session.send('Input.insertText', { text });
        else if (a.clear !== false) await b.pressKey(tab, 'Delete');
        if (a.submit) { await b.pressKey(tab, 'Enter'); await b.settle(b.active); }
        return result(b, { typed: text.length, into: info.desc });
      });
    } },
  { name: 'browser_press', perm: 'exec',
    description: 'Press a key or shortcut in the page: Enter, Tab, Escape, ArrowDown, PageDown, Backspace, F5, a single character, or combinations like Control+A, Shift+Tab.',
    inputSchema: { properties: { key: { type: 'string' } }, required: ['key'] },
    async handler(ctx, a, call) {
      parseKey(a.key);
      const b = await agentBrowser(ctx, call, 'press ' + String(a.key).slice(0, 40));
      return b.run(async () => { await b.pressKey(b.active, a.key); await b.settle(b.active); return result(b, {}); });
    } },
  { name: 'browser_scroll', perm: 'exec',
    description: 'Scroll the page (or the element under ref) by dy pixels (positive = down) and optional dx.',
    inputSchema: { properties: { dy: { type: 'number' }, dx: { type: 'number' }, ref: { type: 'number' } }, required: ['dy'] },
    async handler(ctx, a, call) {
      const b = await agentBrowser(ctx, call, `scroll ${a.dy}`);
      return b.run(async () => {
        const tab = b.active;
        let x = b.viewport.w / 2, y = b.viewport.h / 2;
        if (a.ref != null) ({ x, y } = await b.locate(tab, { ref: a.ref }));
        await tab.session.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: clamp(a.dx, -20000, 20000, 0), deltaY: clamp(a.dy, -20000, 20000, 0) });
        await sleep(350);
        const pos = await b.evalIn(tab, '({ scrollY: Math.round(scrollY), scrollHeight: (document.scrollingElement || document.documentElement).scrollHeight, innerHeight })');
        return { ...pos, ...(await page(b)) };
      });
    } },
  { name: 'browser_screenshot', perm: 'read',
    description: 'Capture the visible page as a PNG (under 1 MB, base64). Prefer browser_snapshot for reading text; use this when layout or images matter.',
    inputSchema: { properties: {} },
    async handler(ctx, a, call) {
      const b = await agentBrowser(ctx, call, 'screenshot');
      return b.run(async () => {
        const s = await b.screenshot(b.active);
        const w = Math.round(b.viewport.w * s.scale), h = Math.round(b.viewport.h * s.scale);
        const pg = await page(b);
        return { description: `Screenshot of "${pg.title || pg.url}", ${w}x${h} PNG, ${s.bytes} bytes`, ...pg, width: w, height: h, bytes: s.bytes, png_base64_truncated: false, png_base64: s.data };
      });
    } },
  { name: 'browser_evaluate', perm: 'exec',
    description: 'Run a JavaScript expression in the page and return its JSON value (promises are awaited). Only available when the browser\'s owner allows JavaScript evaluation by agents.',
    inputSchema: { properties: { expression: { type: 'string' } }, required: ['expression'] },
    async handler(ctx, a, call) {
      if (!ctx.upstream.config.allowEval) throw new Error(`JavaScript evaluation by agents is off for "${ctx.upstream.name}". The owner can turn on "Allow JavaScript evaluation by agents".`);
      const expr = String(a.expression || '');
      if (!expr.trim() || expr.length > 100_000) throw new Error('expression is empty or over 100,000 characters.');
      const b = await agentBrowser(ctx, call, 'evaluate ' + expr.slice(0, 200));
      return b.run(async () => {
        const v = await b.evalIn(b.active, expr, { timeout: 30_000 });
        let json = JSON.stringify(v === undefined ? null : v);
        const truncated = json.length > 50_000;
        if (truncated) json = json.slice(0, 50_000);
        return { result: truncated ? json : v ?? null, ...(truncated ? { truncated: true } : {}), ...(await page(b)) };
      });
    } },
  { name: 'browser_tabs', perm: 'read',
    description: 'List tabs (action=list), or open a new tab with url (action=open), close one (action=close, id), or switch the visible tab (action=switch, id). open/close/switch need the exec permission.',
    inputSchema: { properties: { action: { type: 'string', enum: ['list', 'open', 'close', 'switch'] }, id: { type: 'string' }, url: { type: 'string' } } },
    async handler(ctx, a, call) {
      const act = a.action || 'list';
      if (!['list', 'open', 'close', 'switch'].includes(act)) throw new Error('action must be list, open, close or switch');
      let url = null;
      if (act !== 'list') await needExec(ctx, `browser_tabs ${act}`);
      if (act === 'open' && a.url) url = checkUrl(normalizeInput(a.url), { ...opts(ctx.upstream.config), agent: true });
      const b = await agentBrowser(ctx, call, `tabs ${act}${a.id ? ' ' + a.id : ''}${url ? ' ' + url.slice(0, 200) : ''}`);
      return b.run(async () => {
        if (act === 'open') {
          if (url && !opts(b.cfg).allowPrivate && await resolvesPrivate(new URL(url).hostname)) throw new Error(`${new URL(url).hostname} resolves to a private address.`);
          const tab = await b.newTab(); await b.activate(tab);
          if (url) await b.navigate(tab, url);
        } else if (act === 'close' || act === 'switch') {
          const tab = b.tabs.get(String(a.id || ''));
          if (!tab) throw new Error(`No tab ${a.id}. Use action=list.`);
          if (act === 'close') { await b.cdp.send('Target.closeTarget', { targetId: tab.targetId }); await sleep(200); }
          else await b.activate(tab);
        }
        if (b.active) await page(b);
        if (act === 'open' && url) await enforceAllowlist(b);
        return [...b.tabs.values()].map((t) => ({ id: t.targetId, title: t.title, url: t.url, active: t === b.active }));
      });
    } },
];
