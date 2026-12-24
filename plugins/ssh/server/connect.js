// Connecting and signing in to a host.
import crypto from 'node:crypto';
import ssh2 from 'ssh2';
import { jumpContexts } from './jump.js';
import * as vault from './vault.js';

const { Client } = ssh2;
const fp = (key) => 'SHA256:' + crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
export const send = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };

// Wait for one JSON message of a given type from the browser.
export function waitFor(ws, type, ms = 120_000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { off(); reject(new Error('No answer from the browser')); }, ms);
    const onMsg = (d, bin) => { if (bin) return; try { const m = JSON.parse(d); if (m.t === type) { off(); resolve(m); } } catch {} };
    const onClose = () => { off(); reject(new Error('Browser closed')); };
    const off = () => { clearTimeout(t); ws.off('message', onMsg); ws.off('close', onClose); };
    ws.on('message', onMsg); ws.on('close', onClose);
  });
}

// Connect and authenticate, asking the browser for host-key trust and any missing credentials.
// With ws = null (agent tools) nothing is asked: the host key must already be pinned and the
// credentials stored. Resolves with a ready ssh2 Client, or rejects with a user-facing message.
// With jump hosts, each hop is a full SSH connection of its own inside the one before.
export async function connect(ctx, ws) {
  const open = [], end = () => { for (const c of open.splice(0).reverse()) { try { c.end(); } catch { /* already closed */ } } };
  for (const hop of [...jumpContexts(ctx), ctx]) {
    if (ws?.readyState > 1) { end(); throw new Error('Browser closed'); }
    try { open.push(await connectOne(hop, ws, open.length ? await tunnel(open.at(-1), hop.upstream.config) : undefined)); }
    catch (e) { end(); throw hop === ctx ? e : Object.assign(new Error(`Jump host "${hop.upstream.name}": ${e.message}`), { unreachable: e.unreachable }); }
  }
  const target = open.pop();
  target.asked = target.asked || open.some((c) => c.asked); // the user typed something to sign in
  target.once('close', end);
  return target;
}
const tunnel = (conn, { host, port }) => new Promise((resolve, reject) => {
  conn.forwardOut('127.0.0.1', 0, host, Number(port) || 22, (e, stream) => (e ? reject(Object.assign(new Error(`The jump host could not reach ${host}:${Number(port) || 22} (${e.message}).`), { unreachable: true })) : resolve(stream)));
});

function connectOne(ctx, ws, sock) {
  const cfg = ctx.upstream.config, sec = { ...ctx.secrets };
  // A saved key from the owner's key manager (keyRef) takes the place of a key stored on the connection.
  if (cfg.keyRef) {
    const k = vault.secret(ctx.owner, String(cfg.keyRef));
    if (!k) throw new Error('The saved SSH key for this connection was deleted. Pick another key in its settings.');
    sec.privateKey = k.privateKey; sec.passphrase = k.passphrase;
  }
  return new Promise((resolve, reject) => { (async () => {
    if (!cfg.host || !cfg.username) return reject(new Error('This connection has no host or username.'));
    const conn = new Client();
    let hostKeyOk = false, settled = false;
    const done = (err) => { if (settled) return; settled = true; if (err) { try { conn.end(); } catch {} reject(err); } else resolve(conn); };
    ws?.on('close', () => done(new Error('Browser closed'))); // once connected, the caller decides
    const askBrowser = async (prompts, name = '', instructions = '') => {
      if (!ws) throw new Error('This connection needs an interactive sign-in; store a password or key for agent use.');
      conn.asked = true;
      send(ws, { t: 'prompt', name, instructions, prompts });
      const m = await waitFor(ws, 'answers');
      return Array.isArray(m.answers) ? m.answers.map((a) => String(a ?? '').slice(0, 4096)) : [];
    };
    let password = sec.password;
    if (!password && !sec.privateKey) {
      try { [password] = await askBrowser([{ prompt: `Password for ${cfg.username}@${cfg.host}`, echo: false }]); } catch (e) { return done(e); }
      if (!ws) return;
    }
    conn.on('keyboard-interactive', (name, instructions, lang, prompts, finish) => {
      if (prompts.length === 1 && /password/i.test(prompts[0].prompt) && password) return finish([password]);
      askBrowser(prompts.map((p) => ({ prompt: p.prompt, echo: !!p.echo })), name, instructions).then(finish, () => finish([]));
    });
    conn.on('ready', () => done());
    conn.on('error', (e) => {
      ctx.log('ssh error', e.level || e.code || '');
      // unreachable: it's the network or the host, not the sign-in or this connection's settings
      const unreachable = ['client-socket', 'client-timeout'].includes(e.level) || /before handshake|handshake timeout/i.test(e.message);
      done(Object.assign(new Error(!hostKeyOk && /host key|verification/i.test(e.message) ? (cfg.hostKey ? 'The server’s host key changed. If that is expected, clear the pinned key in the connection settings.' : 'Host key not trusted.')
        : e.level === 'client-authentication' ? 'Authentication failed.' : e.code === 'ECONNREFUSED' ? 'Connection refused.' : e.code === 'ENOTFOUND' ? 'Host not found.' : e.code === 'ETIMEDOUT' || e.level === 'client-timeout' ? 'Connection timed out.' : 'SSH error: ' + e.message), { unreachable }));
    });
    conn.connect({
      sock, host: cfg.host, port: Number(cfg.port) || 22, username: cfg.username,
      password, privateKey: sec.privateKey || undefined, passphrase: sec.passphrase || undefined,
      tryKeyboard: true, readyTimeout: 20_000, keepaliveInterval: 20_000,
      hostVerifier: (key, verify) => {
        const f = fp(key);
        if (cfg.hostKey) { hostKeyOk = cfg.hostKey === f; if (!hostKeyOk) ctx.log('host key MISMATCH'); return verify(hostKeyOk); }
        if (!ws) { done(new Error('Open this connection in the browser once to trust its host key before agents can use it.')); return verify(false); }
        // Only the owner or a manager may trust a new host for a shared connection.
        if (ctx.access === 'use') { send(ws, { t: 'error', message: `This server's key isn't trusted yet. Ask ${ctx.owner} to connect once first.` }); return verify(false); }
        send(ws, { t: 'hostkey', fingerprint: f, host: `${cfg.host}:${Number(cfg.port) || 22}` });
        waitFor(ws, 'trust').then((m) => {
          hostKeyOk = !!m.accept;
          if (hostKeyOk) { ctx.saveConfig({ hostKey: f }); cfg.hostKey = f; ctx.log('pinned host key'); }
          verify(hostKeyOk);
        }, () => verify(false));
      },
    });
  })().catch(reject); });
}
