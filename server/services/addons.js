// On-demand add-ons: large optional tools (agent CLIs, Chromium) are not in the image. They are
// downloaded the first time something needs them, or from Admin → Add-ons, into the /tools volume.
// In the container the download runs as root through docker/tools.sh (fixed sudo rule, whitelist);
// in development npm packages go to data/tools and Chromium falls back to a local Chrome.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Settings } from '../core/store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const TOOLS = process.env.WEBDESK_TOOLS || path.join(process.env.WEBREMOTE_DATA_DIR || path.join(ROOT, 'data'), 'tools');
const SCRIPT = process.env.WEBDESK_TOOLS_SCRIPT || '';           // set in the image: run via sudo as root
const SUDO = process.env.WEBDESK_TOOLS_SUDO === '1';

export const CATALOG = {
  'claude-code': { label: 'Claude Code', bin: 'claude', npm: '@anthropic-ai/claude-code', size: '~200 MB' },
  codex: { label: 'Codex', bin: 'codex', npm: '@openai/codex', size: '~150 MB' },
  opencode: { label: 'OpenCode', bin: 'opencode', npm: 'opencode-ai', size: '~120 MB' },
  chromium: { label: 'Chromium (headless browsers)', bin: 'chromium', size: '~400 MB' },
};
export const forAgent = (agent) => ({ claude: 'claude-code', codex: 'codex', opencode: 'opencode' }[agent]);
export const binDirs = () => [path.join(TOOLS, 'bin'), path.join(TOOLS, 'npm', 'bin')];
export const pathWith = (p = process.env.PATH || '') => [...binDirs(), p].join(':');

const SYSTEM_CHROME = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
export function binPath(id) {
  const c = CATALOG[id]; if (!c) return null;
  // /tools first, then anything already on PATH (a system install counts too).
  for (const d of [...binDirs(), ...String(process.env.PATH || '').split(':').filter(Boolean)]) { const p = path.join(d, c.bin); try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile()) return p; } catch {} }
  if (id === 'chromium' && !SCRIPT) return SYSTEM_CHROME.find((p) => fs.existsSync(p)) || null;
  return null;
}
export const installed = (id) => !!binPath(id);
export const autoInstall = () => (Settings.get().addons?.autoInstall ?? true) !== false;
export function setAutoInstall(on) { Settings.update({ config: { addons: { ...(Settings.get().addons || {}), autoInstall: !!on } } }); }

const jobs = new Map(); // id -> { promise, log: [], error, startedAt, action }
const tail = (job, d) => { for (const l of String(d).split(/\r?\n/)) if (l.trim()) job.log.push(l.slice(0, 300)); if (job.log.length > 40) job.log.splice(0, job.log.length - 40); };

function run(action, id) {
  if (SCRIPT) return spawn(SUDO ? 'sudo' : 'sh', SUDO ? ['-n', SCRIPT, action, id] : [SCRIPT, action, id], { env: { PATH: process.env.PATH, WEBDESK_TOOLS: TOOLS } });
  // Development: npm packages into data/tools/npm; no Chromium download.
  if (id === 'chromium') return null;
  fs.mkdirSync(TOOLS, { recursive: true });
  return spawn('npm', [action === 'install' ? 'i' : 'rm', '-g', '--prefix', path.join(TOOLS, 'npm'), '--no-audit', '--no-fund', '--loglevel=error', CATALOG[id].npm], { env: process.env });
}

/** Start (or join) an install/remove. Resolves when finished; rejects with a readable error. */
export function start(action, id, onLine) {
  if (!CATALOG[id]) return Promise.reject(new Error('Unknown add-on'));
  const cur = jobs.get(id);
  if (cur && !cur.done) { if (onLine) cur.listeners.add(onLine); return cur.promise; }
  const job = { action, log: [], error: null, done: false, startedAt: Date.now(), listeners: new Set(onLine ? [onLine] : []) };
  job.promise = new Promise((resolve, reject) => {
    const child = run(action, id);
    if (!child) { job.done = true; job.error = 'Chromium can only be downloaded in the container. Install Chrome locally for development.'; return reject(new Error(job.error)); }
    const out = (d) => { tail(job, d); for (const fn of job.listeners) try { fn(String(d)); } catch {} };
    child.stdout.on('data', out); child.stderr.on('data', out);
    child.on('error', (e) => { job.done = true; job.error = e.message; reject(e); });
    child.on('close', (code) => {
      job.done = true;
      if (code === 0) { console.log(`[addons] ${action} ${id}: ok`); resolve(); }
      else { job.error = job.log.slice(-3).join(' ') || `exited with code ${code}`; console.warn(`[addons] ${action} ${id} failed: ${job.error}`); reject(new Error(`${CATALOG[id].label} could not be ${action === 'install' ? 'installed' : 'removed'}: ${job.error}`)); }
    });
  });
  job.promise.catch(() => {});
  jobs.set(id, job);
  console.log(`[addons] ${action} ${id}`);
  return job.promise;
}

/** Make sure a tool exists, downloading it on first use when allowed. */
export async function ensure(id, onLine) {
  if (installed(id)) return binPath(id);
  if (!autoInstall()) throw new Error(`${CATALOG[id].label} is not installed. An admin can install it under Admin → Add-ons.`);
  onLine?.(`Downloading ${CATALOG[id].label} (${CATALOG[id].size}, first use only)…\n`);
  await start('install', id, onLine);
  if (!installed(id)) throw new Error(`${CATALOG[id].label} was downloaded but cannot be found.`);
  return binPath(id);
}

export function status() {
  return Object.entries(CATALOG).map(([id, c]) => {
    const j = jobs.get(id);
    return { id, label: c.label, size: c.size, installed: installed(id), system: installed(id) && !binDirs().some((d) => binPath(id).startsWith(d + path.sep)),
      busy: !!(j && !j.done), action: j?.action || null, error: j?.done ? j.error : null, log: j ? j.log.slice(-8) : [] };
  });
}
