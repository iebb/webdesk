// SSH plugin: a real terminal (xterm.js) and an SFTP file browser over the gateway's SSH client
// (ssh2, pure JS). One upstream = one SSH host. Credentials stay on the gateway unless the user
// types a password per session (never stored). Host keys are pinned: trusted on first use after
// the user confirms the SHA256 fingerprint; any later change is refused.
//
// Browser <-> gateway on /ws/session/<upstream>/<device>?mode=terminal|files
//   both modes, gateway -> browser JSON:
//     {t:'hostkey', fingerprint} | {t:'prompt', name, instructions, prompts:[{prompt, echo}]} | {t:'ready', home?} | {t:'error', message}
//   both modes, browser -> gateway JSON: {t:'trust', accept} | {t:'answers', answers:[...]}
//   terminal: binary frames = terminal bytes both ways; {t:'resize', cols, rows}; gateway sends {t:'exit', code, signal}
//   agent: like terminal, but runs the connection's agent command inside a named tmux session
//          (so Claude Code, Codex, Orca, Goose, Aider... keep running after the tab closes)
//   files: see sftp.js
import crypto from 'node:crypto';
import ssh2 from 'ssh2';
import { serveSftp } from './sftp.js';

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
// Resolves with a ready ssh2 Client, or rejects with a user-facing message.
function connect(ctx, ws) {
  const cfg = ctx.upstream.config, sec = ctx.secrets;
  return new Promise(async (resolve, reject) => {
    if (!cfg.host || !cfg.username) return reject(new Error('This connection has no host or username.'));
    const conn = new Client();
    let hostKeyOk = false, settled = false;
    const done = (err) => { if (settled) return; settled = true; if (err) { try { conn.end(); } catch {} reject(err); } else resolve(conn); };
    ws.on('close', () => { try { conn.end(); } catch {} done(new Error('Browser closed')); });
    const askBrowser = async (prompts, name = '', instructions = '') => {
      send(ws, { t: 'prompt', name, instructions, prompts });
      const m = await waitFor(ws, 'answers');
      return Array.isArray(m.answers) ? m.answers.map((a) => String(a ?? '').slice(0, 4096)) : [];
    };
    let password = sec.password;
    if (!password && !sec.privateKey) {
      try { [password] = await askBrowser([{ prompt: `Password for ${cfg.username}@${cfg.host}`, echo: false }]); } catch (e) { return done(e); }
    }
    conn.on('keyboard-interactive', (name, instructions, lang, prompts, finish) => {
      if (prompts.length === 1 && /password/i.test(prompts[0].prompt) && password) return finish([password]);
      askBrowser(prompts.map((p) => ({ prompt: p.prompt, echo: !!p.echo })), name, instructions).then(finish, () => finish([]));
    });
    conn.on('ready', () => done());
    conn.on('error', (e) => {
      ctx.log('ssh error', e.level || e.code || '');
      done(new Error(!hostKeyOk && /host key|verification/i.test(e.message) ? (cfg.hostKey ? 'The server’s host key changed. If that is expected, clear the pinned key in the connection settings.' : 'Host key not trusted.')
        : e.level === 'client-authentication' ? 'Authentication failed.' : e.code === 'ECONNREFUSED' ? 'Connection refused.' : e.code === 'ENOTFOUND' ? 'Host not found.' : e.code === 'ETIMEDOUT' ? 'Connection timed out.' : 'SSH error: ' + e.message));
    });
    conn.connect({
      host: cfg.host, port: Number(cfg.port) || 22, username: cfg.username,
      password, privateKey: sec.privateKey || undefined, passphrase: sec.passphrase || undefined,
      tryKeyboard: true, readyTimeout: 20_000, keepaliveInterval: 20_000,
      hostVerifier: (key, verify) => {
        const f = fp(key);
        if (cfg.hostKey) { hostKeyOk = cfg.hostKey === f; if (!hostKeyOk) ctx.log('host key MISMATCH'); return verify(hostKeyOk); }
        // Only the owner or a manager may trust a new host for a shared connection.
        if (ctx.access === 'use') { send(ws, { t: 'error', message: `This server's key isn't trusted yet. Ask ${ctx.owner} to connect once first.` }); return verify(false); }
        send(ws, { t: 'hostkey', fingerprint: f });
        waitFor(ws, 'trust').then((m) => {
          hostKeyOk = !!m.accept;
          if (hostKeyOk) { ctx.saveConfig({ hostKey: f }); cfg.hostKey = f; ctx.log('pinned host key'); }
          verify(hostKeyOk);
        }, () => verify(false));
      },
    });
  });
}

// Single-quote for a POSIX shell.
const sq = (x) => `'${String(x).replace(/'/g, `'\\''`)}'`;
export function agentCommand(cfg) {
  const cmd = String(cfg.agentCommand || '').trim();
  if (!cmd) return null;
  const name = String(cfg.agentSession || 'webdesk').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'webdesk';
  const cd = cfg.agentDir ? `cd ${sq(cfg.agentDir)} && ` : '';
  // Attach to (or create) the tmux session; without tmux, just run the agent.
  return `${cd}if command -v tmux >/dev/null 2>&1; then exec tmux new-session -A -s ${sq(name)} ${sq(cmd)}; else echo '[webdesk] tmux not found: the agent stops when you close this tab.'; exec sh -lc ${sq(cmd)}; fi`;
}

async function terminal(ctx, ws, conn, query, command) {
  const cols = Math.min(500, Math.max(10, Number(query.get('cols')) || 100)), rows = Math.min(300, Math.max(4, Number(query.get('rows')) || 30));
  const pty = { term: 'xterm-256color', cols, rows };
  const open = command ? (cb) => conn.exec(command, { pty }, cb) : (cb) => conn.shell(pty, cb);
  open((err, s) => {
    if (err) { send(ws, { t: 'error', message: 'Could not open a shell: ' + err.message }); return ws.close(); }
    send(ws, { t: 'ready' });
    s.on('data', (d) => { if (ws.readyState === 1) ws.send(d, { binary: true }); });
    s.stderr.on('data', (d) => { if (ws.readyState === 1) ws.send(d, { binary: true }); });
    s.on('exit', (code, signal) => send(ws, { t: 'exit', code, signal }));
    s.on('close', () => { if (ws.readyState <= 1) ws.close(1000); });
    ws.on('message', (d, bin) => {
      if (bin) { s.write(d); return; }
      let m; try { m = JSON.parse(d); } catch { return; }
      if (m.t === 'resize') s.setWindow(Math.min(300, Math.max(4, m.rows | 0)), Math.min(500, Math.max(10, m.cols | 0)), 0, 0);
    });
  });
}

const adapter = {
  kind: 'ssh',
  label: 'SSH host',
  description: 'A real terminal and an SFTP file browser on any SSH server.',
  actions: { terminal: 'terminal.js', files: 'files.js', agent: { viewer: 'terminal.js', label: 'Agent', icon: 'agent' } },
  fields: [
    { key: 'host', label: 'Host', type: 'text', required: true },
    { key: 'port', label: 'Port', type: 'number', default: 22 },
    { key: 'username', label: 'Username', type: 'text', required: true },
    { key: 'password', label: 'Password (blank = ask each time)', type: 'password', secret: true },
    { key: 'privateKey', label: 'Private key (OpenSSH/PEM)', type: 'textarea', secret: true },
    { key: 'passphrase', label: 'Key passphrase', type: 'password', secret: true },
    { key: 'hostKey', label: 'Pinned host key (SHA256:…, learned on first connect)', type: 'text' },
    { key: 'agentCommand', label: 'Agent command (optional): claude, codex, orca, goose, aider…', type: 'text' },
    { key: 'agentDir', label: 'Agent working directory', type: 'text' },
    { key: 'agentSession', label: 'tmux session name', type: 'text', default: 'webdesk' },
  ],
  async listDevices(ctx) {
    const c = ctx.upstream.config;
    return [{ id: 'shell', name: c.host ? `${c.username ? c.username + '@' : ''}${c.host}${c.port && c.port !== 22 ? ':' + c.port : ''}` : '(no host)', platform: 'SSH', actions: ['terminal', 'files', ...(c.agentCommand ? ['agent'] : [])] }];
  },
  async viewerConfig(ctx, deviceId, req, action) { return { publicMode: ctx.session.publicMode, mode: action }; },
  async wsSession(ctx, ws, { query, action }) {
    if (action === 'files' && ctx.session.publicMode) {
      send(ws, { t: 'error', message: 'File transfer is off on shared computers. Sign in on your own device to browse files.' });
      return ws.close(1000);
    }
    let conn;
    try { conn = await connect(ctx, ws); } catch (e) { send(ws, { t: 'error', message: e.message }); if (ws.readyState <= 1) ws.close(1000); return; }
    ws.on('close', () => { try { conn.end(); } catch {} });
    conn.on('close', () => { if (ws.readyState <= 1) ws.close(1000); });
    ctx.log(`ssh ready (${action})`);
    if (action === 'files') return serveSftp(ctx, ws, conn);
    if (action === 'agent') {
      const cmd = agentCommand(ctx.upstream.config);
      if (!cmd) { send(ws, { t: 'error', message: 'No agent command is set for this connection.' }); return ws.close(1000); }
      return terminal(ctx, ws, conn, query, cmd);
    }
    return terminal(ctx, ws, conn, query);
  },
};

export default function setup(webdesk) { webdesk.protocol(adapter); }
