// Starting Chromium (or finding a remote one) and stopping it.
import { spawn } from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import * as addons from '#server/services/addons.js';
import * as sandbox from '#server/services/sandbox.js';
import { CDP, resolveEndpoint } from './cdp.js';
import { NO_SANDBOX, ROOT, RUNNER } from './config.js';

// Where Chromium comes from: an existing DevTools endpoint, or a process of our own.
export async function remoteUrl(secrets) {
  const url = String(secrets.cdpUrl || '').trim();
  if (!url) throw new Error('This browser has no DevTools URL. Edit the connection and paste a ws://…/devtools/browser/… or browserless URL.');
  // Never the gateway's own host (loopback, link-local/metadata): that is where other users' processes live.
  let host; try { host = new URL(url).hostname.replace(/^\[|\]$/g, ''); } catch { throw new Error('The DevTools URL is not a valid URL.'); }
  if (process.env.WEBDESK_BROWSER_ALLOW_LOCAL_CDP !== '1') {
    const addrs = net.isIP(host) ? [host] : /^localhost$|\.localhost$/i.test(host) ? ['127.0.0.1'] : (await dns.promises.lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
    if (addrs.some((a) => /^(127\.|0\.|169\.254\.)/.test(a) || /^(::1?|::ffff:(127|0|169\.254)\.|fe[89ab])/i.test(a))) throw new Error('The DevTools URL must not point at this server or a link-local address.');
  }
  return resolveEndpoint(url);
}

export function spawnLocal(b) {
  const id = b.id.replace(/[^A-Za-z0-9_-]/g, '');
  const args = ['start', id, String(b.viewport.w), String(b.viewport.h), ...(NO_SANDBOX ? ['nosandbox'] : [])];
  const chrome = process.env.WEBDESK_CHROME || addons.binPath('chromium');
  const env = { PATH: addons.pathWith(), LANG: process.env.LANG || 'C.UTF-8', WEBDESK_WS_ROOT: ROOT, ...(chrome ? { WEBDESK_CHROME: chrome } : {}) };
  if (!sandbox.enabled()) fs.mkdirSync(path.join(ROOT, 'browsers'), { recursive: true, mode: 0o700 });
  // DevTools runs over a pipe (fds 3 and 4), never a TCP port another process on this host could reach.
  const stdio = ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'];
  const child = sandbox.enabled()
    ? spawn('sudo', ['-n', '-C', '5', '-u', sandbox.userFor('br', id), RUNNER, ...args], { env, stdio })
    : spawn('sh', [RUNNER, ...args], { env, stdio });
  b.child = child;
  const cdp = CDP.fromPipe(child.stdio[3], child.stdio[4]);
  return new Promise((resolve, reject) => {
    let buf = '', done = false;
    const fin = (e, v) => { if (done) return; done = true; clearTimeout(t); e ? reject(e) : resolve(v); };
    const t = setTimeout(() => { fin(new Error('Chromium did not start within 30 seconds.')); try { child.kill('SIGKILL'); } catch {} }, 30_000);
    child.stderr.on('data', (d) => { buf = (buf + d).slice(-8192); }); // keep draining
    child.on('error', (e) => fin(new Error('Could not start Chromium: ' + e.message)));
    child.on('exit', (code) => {
      const last = buf.split('\n').map((l) => l.trim()).filter(Boolean).slice(-3).join(' ').slice(0, 400);
      fin(new Error(code === 127 || /not installed/.test(last) ? 'Chromium is not installed on this server.' : `Chromium exited (${code}). ${last}`));
      b.child = null; b.close('The browser process exited.');
    });
    cdp.send('Browser.getVersion', {}, undefined, { timeout: 29_000 }).then(() => fin(null, cdp), (e) => fin(e));
  });
}

export function stopChild(b, child) {
  const id = b.id.replace(/[^A-Za-z0-9_-]/g, '');
  const stop = () => sandbox.enabled() ? spawn('sudo', ['-n', '-u', sandbox.userFor('br', id), RUNNER, 'stop', id], { stdio: 'ignore' }).on('error', () => {}) : child.kill('SIGTERM');
  const t1 = setTimeout(() => { try { stop(); } catch {} }, 3000);
  const t2 = setTimeout(() => { try { sandbox.enabled() ? stop() : child.kill('SIGKILL'); } catch {} }, 8000);
  child.once('exit', () => { clearTimeout(t1); clearTimeout(t2); });
}
