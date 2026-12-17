// One unprivileged OS user per agent workspace ('ws') and per headless browser ('br'), created on demand
// by the root helper docker/sandbox.sh (fixed sudo rule). Off when WEBDESK_SANDBOX is unset (development):
// then runners start as the gateway's own user.
import { spawnSync, spawn } from 'node:child_process';

const HELPER = process.env.WEBDESK_SANDBOX || '';
const cache = new Map();
export const enabled = () => !!HELPER;

/** The sandbox user for this workspace/browser id (created if needed), or '' when sandboxing is off. */
export function userFor(kind, id) {
  if (!HELPER) return '';
  const k = `${kind}:${id}`;
  if (cache.has(k)) return cache.get(k);
  const r = spawnSync('sudo', ['-n', HELPER, 'user', kind, id], { encoding: 'utf8', timeout: 20_000 });
  const name = String(r.stdout || '').trim();
  if (r.status !== 0 || !/^wd[0-9a-f]{14}$/.test(name)) throw new Error('Could not prepare the sandbox user: ' + String(r.stderr || r.error?.message || r.status).trim().slice(0, 200));
  cache.set(k, name);
  return name;
}

/** Delete a browser profile and its user. */
export function wipeBrowser(id) {
  cache.delete(`br:${id}`);
  if (!HELPER) return null;
  const p = spawn('sudo', ['-n', HELPER, 'wipe', 'br', id], { stdio: 'ignore' }); p.on('error', () => {});
  return p;
}
