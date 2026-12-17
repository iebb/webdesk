// The browser of each connection: started on first use, shared, and closed when idle.
import { Browser } from './browser.js';
import { IDLE_MS, browsers, settings } from './config.js';
import { sigOf } from './keys.js';

// The browser for a connection: started on first use, then shared.
export async function getBrowser(ctx) {
  const id = ctx.upstream.id, cfg = ctx.upstream.config, sec = ctx.secrets;
  let b = browsers.get(id);
  if (b && b.sig !== sigOf(cfg, sec)) { await b.close('The connection settings changed.'); b = null; }
  if (!b) {
    if (cfg.mode !== 'cdp') {
      const st = settings();
      if (st.adminsOnlyLocal && ctx.session.role !== 'admin') throw new Error('Only admins may run browsers on this server. Use a remote DevTools (CDP) endpoint instead.');
      const n = [...browsers.values()].filter((x) => x.mode === 'local' && !x.dead).length;
      if (n >= st.maxLocal) throw new Error(`This server already runs ${n} browsers (the limit). Close one, or wait for an idle one to shut down.`);
    }
    b = new Browser(id, cfg, sec);
    browsers.set(id, b);
    b.ready = b.start().catch(async (e) => { await b.close(e.message); throw e; });
  }
  b.cfg = cfg; b.touch();
  await b.ready;
  if (b.dead) throw new Error('The browser stopped. Try again.');
  return b;
}

setInterval(() => {
  for (const b of browsers.values()) if (!b.viewers.size && Date.now() - b.lastUsed > IDLE_MS) b.close('Closed after 15 minutes idle.');
}, Math.min(60_000, IDLE_MS)).unref();
process.once('exit', () => { for (const b of browsers.values()) try { b.child?.kill('SIGTERM'); } catch {} });
