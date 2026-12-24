// Web-triggered updates. The gateway never touches Docker: it drops a request into the host
// updater's inbox and reads results from its outbox (read-only mount). See deploy/updater/.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.env.WEBDESK_UPDATES_DIR || '/updates';
const IN = path.join(ROOT, 'inbox'), OUT = path.join(ROOT, 'outbox');
/** The release this is, from package.json. REVISION is the exact commit. */
export const VERSION = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
export const REVISION = process.env.WEBDESK_REVISION || 'dev';
const readJson = (f) => { try { const s = fs.readFileSync(path.join(OUT, f), 'utf8'); return s.length < 64 << 10 ? JSON.parse(s) : null; } catch { return null; } };
export const available = () => fs.existsSync(IN) && fs.existsSync(OUT);

export function status() {
  if (!available()) return { enabled: false, current: REVISION };
  const a = readJson('available.json') || {};
  const st = readJson('status.json') || { state: 'idle' };
  let log = [];
  try { log = fs.readFileSync(path.join(OUT, 'log.txt'), 'utf8').split('\n').filter(Boolean).slice(-12); } catch {}
  const pending = fs.existsSync(path.join(IN, 'request.json'));
  const short = (x) => (typeof x === 'string' ? x.slice(0, 7) : null);
  return {
    enabled: true, current: REVISION, latest: short(a.latest), checked: a.checked || null, branch: a.branch || null,
    upToDate: !!a.latest && !!a.current && a.latest === a.current,
    changes: Array.isArray(a.changes) ? a.changes.slice(0, 50).map((c) => ({ id: String(c.id || '').slice(0, 12), subject: String(c.subject || '').slice(0, 160) })) : [],
    state: pending ? 'queued' : String(st.state || 'idle'), message: String(st.message || ''), at: st.at || null, log,
  };
}

export function request(ref, by) {
  if (!available()) throw Object.assign(new Error('Updates are not set up on this server.'), { status: 400 });
  if (!/^(latest|[0-9a-f]{7,40})$/.test(String(ref))) throw Object.assign(new Error('Invalid version.'), { status: 400 });
  const tmp = path.join(IN, `.request-${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify({ ref, by: String(by).slice(0, 64), at: new Date().toISOString() }), { mode: 0o600 });
  fs.renameSync(tmp, path.join(IN, 'request.json'));
  console.log(`[updates] ${by} requested update to ${ref}`);
}
