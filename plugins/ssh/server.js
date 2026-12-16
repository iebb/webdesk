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
import { serveEditor } from './editor.js';
import { inspectKey, generateKey } from './keys.js';
import * as vault from './vault.js';
import { reachable } from '../../server/probe.js';
import * as recorder from '../../server/record.js';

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
function connect(ctx, ws) {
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
    ws?.on('close', () => { try { conn.end(); } catch {} done(new Error('Browser closed')); });
    const askBrowser = async (prompts, name = '', instructions = '') => {
      if (!ws) throw new Error('This connection needs an interactive sign-in; store a password or key for agent use.');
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
        if (!ws) { done(new Error('Open this connection in the browser once to trust its host key before agents can use it.')); return verify(false); }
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
  })().catch(reject); });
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
    // Recorded (output only, never keystrokes) when the admin turned terminal recording on.
    const rec = recorder.terminal(ctx, { device: command ? 'agent' : 'shell', cols, rows, title: `${ctx.upstream.config.username || ''}@${ctx.upstream.config.host || ctx.upstream.name}` });
    send(ws, { t: 'ready', recording: !!rec });
    s.on('data', (d) => { rec?.output(d); if (ws.readyState === 1) ws.send(d, { binary: true }); });
    s.stderr.on('data', (d) => { rec?.output(d); if (ws.readyState === 1) ws.send(d, { binary: true }); });
    s.on('exit', (code, signal) => send(ws, { t: 'exit', code, signal }));
    s.on('close', () => { rec?.close(); if (ws.readyState <= 1) ws.close(1000); });
    ws.on('close', () => rec?.close());
    ws.on('message', (d, bin) => {
      if (bin) { s.write(d); return; }
      let m; try { m = JSON.parse(d); } catch { return; }
      if (m.t === 'resize') { const r = Math.min(300, Math.max(4, m.rows | 0)), c = Math.min(500, Math.max(10, m.cols | 0)); s.setWindow(r, c, 0, 0); rec?.resize(c, r); }
    });
  });
}

// ---------------- agent (MCP) tools ----------------
const CAP = 200 * 1024;
async function withConn(ctx, fn) {
  const conn = await connect(ctx, null);
  try { return await fn(conn); } finally { try { conn.end(); } catch {} }
}
function exec(conn, command, { timeoutS = 120, stdin } = {}) {
  return new Promise((resolve, reject) => {
    conn.exec(command, (err, s) => {
      if (err) return reject(err);
      let out = Buffer.alloc(0), errb = Buffer.alloc(0), truncated = false;
      const add = (buf, d) => { if (buf.length >= CAP) { truncated = true; return buf; } return Buffer.concat([buf, d.subarray(0, CAP - buf.length)]); };
      const t = setTimeout(() => { try { s.signal('KILL'); s.close(); } catch {} reject(new Error(`Timed out after ${timeoutS}s`)); }, timeoutS * 1000);
      s.on('data', (d) => { out = add(out, d); });
      s.stderr.on('data', (d) => { errb = add(errb, d); });
      s.on('close', (code, signal) => { clearTimeout(t); resolve({ exit_code: code ?? null, signal: signal || undefined, stdout: out.toString('utf8'), stderr: errb.toString('utf8'), ...(truncated ? { truncated: true } : {}) }); });
      if (stdin != null) s.end(stdin); else s.end();
    });
  });
}
const sftpOf = (conn) => new Promise((res, rej) => conn.sftp((e, s) => (e ? rej(e) : res(s))));
const absPath = (p) => { const x = String(p || ''); if (!x.startsWith('/') || x.includes('\0')) throw new Error('Use an absolute path.'); return x; };

const tools = [
  { name: 'ssh_exec', perm: 'exec',
    description: 'Run a shell command on an SSH host (non-interactive, no TTY) and return exit code, stdout and stderr (each capped at 200 KB). Use for devops: inspect services, logs, deploys, docker, git. Avoid destructive commands unless the user asked.',
    inputSchema: { properties: { command: { type: 'string' }, cwd: { type: 'string', description: 'Absolute working directory' }, timeout_s: { type: 'number', description: 'Default 120, max 900' } }, required: ['command'] },
    async handler(ctx, a, call) {
      const cmd = String(a.command || ''); if (!cmd.trim()) throw new Error('command is empty');
      call.detail = 'cmd: ' + cmd.slice(0, 200);
      const full = a.cwd ? `cd ${sq(absPath(a.cwd))} && ${cmd}` : cmd;
      return withConn(ctx, (c) => exec(c, full, { timeoutS: Math.min(900, Math.max(1, Number(a.timeout_s) || 120)) }));
    } },
  { name: 'ssh_list', perm: 'files', description: 'List a directory on an SSH host (SFTP).',
    inputSchema: { properties: { path: { type: 'string', description: 'Absolute path' } }, required: ['path'] },
    async handler(ctx, a, call) {
      const dir = absPath(a.path); call.detail = 'list ' + dir;
      return withConn(ctx, async (c) => { const sf = await sftpOf(c); const list = await new Promise((res, rej) => sf.readdir(dir, (e, l) => (e ? rej(e) : res(l))));
        return list.map((x) => ({ name: x.filename, dir: x.attrs.isDirectory(), size: x.attrs.size, mtime: new Date(x.attrs.mtime * 1000).toISOString() })); });
    } },
  { name: 'ssh_read_file', perm: 'files', description: 'Read a UTF-8 text file from an SSH host (up to 1 MB).',
    inputSchema: { properties: { path: { type: 'string' } }, required: ['path'] },
    async handler(ctx, a, call) {
      const file = absPath(a.path); call.detail = 'read ' + file;
      return withConn(ctx, async (c) => { const sf = await sftpOf(c);
        const st = await new Promise((res, rej) => sf.stat(file, (e, v) => (e ? rej(e) : res(v))));
        if (st.size > 1 << 20) throw new Error(`File is ${st.size} bytes; the limit is 1 MB. Use ssh_exec with head/tail/grep instead.`);
        const buf = await new Promise((res, rej) => sf.readFile(file, (e, v) => (e ? rej(e) : res(v))));
        if (buf.subarray(0, 8192).includes(0)) throw new Error('That looks like a binary file.');
        return buf.toString('utf8'); });
    } },
  { name: 'ssh_write_file', perm: 'files', description: 'Write (or append to) a UTF-8 text file on an SSH host.',
    inputSchema: { properties: { path: { type: 'string' }, content: { type: 'string' }, append: { type: 'boolean' } }, required: ['path', 'content'] },
    async handler(ctx, a, call) {
      const file = absPath(a.path); const content = String(a.content ?? '');
      if (content.length > 4 << 20) throw new Error('Content over 4 MB.');
      call.detail = `${a.append ? 'append' : 'write'} ${file} (${content.length} chars)`;
      return withConn(ctx, async (c) => { const sf = await sftpOf(c);
        await new Promise((res, rej) => sf[a.append ? 'appendFile' : 'writeFile'](file, content, (e) => (e ? rej(e) : res())));
        return { ok: true, path: file, bytes: Buffer.byteLength(content) }; });
    } },
];

const adapter = {
  /** For other plugins (via webdesk.connection): run one command on this host. Host key must be pinned. */
  async runCommand(ctx, command, opts = {}) { return withConn(ctx, (conn) => exec(conn, command, opts)); },
  kind: 'ssh',
  icon: "M4 4.5h16a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18V6A1.5 1.5 0 0 1 4 4.5zM6.5 9.5l3 2.5-3 2.5M11.5 15h5",
  category: 'server', monogram: 'SSH', shortLabel: 'SSH', order: 40,
  tools,
  label: 'SSH host',
  description: 'A real terminal and an SFTP file browser on any SSH server.',
  actions: { terminal: 'terminal.js', editor: { viewer: 'editor.js', label: 'Editor', icon: 'code' }, files: 'files.js', agent: { viewer: 'terminal.js', label: 'Agent', icon: 'agent' } },
  fields: [
    { key: 'host', label: 'Host', type: 'text', required: true },
    { key: 'port', label: 'Port', type: 'number', default: 22 },
    { key: 'username', label: 'Username', type: 'text', required: true },
    { key: 'password', label: 'Password (blank = ask each time)', type: 'password', secret: true },
    { key: 'privateKey', label: 'Private key', type: 'sshkey', secret: true },
    { key: 'keyRef', label: 'Saved key', type: 'hidden' },
    { key: 'passphrase', label: 'Key passphrase', type: 'password', secret: true },
    { key: 'hostKey', label: 'Pinned host key (SHA256:…, learned on first connect)', type: 'text' },
    { key: 'agentCommand', label: 'Agent command (optional): claude, codex, orca, goose, aider…', type: 'text' },
    { key: 'agentDir', label: 'Agent working directory', type: 'text' },
    { key: 'agentSession', label: 'tmux session name', type: 'text', default: 'webdesk' },
  ],
  async listDevices(ctx) {
    const c = ctx.upstream.config;
    const online = c.host ? await reachable(c.host, Number(c.port) || 22) : false;
    return [{ id: 'shell', online, probed: true, name: c.host ? `${c.username ? c.username + '@' : ''}${c.host}${c.port && c.port !== 22 ? ':' + c.port : ''}` : '(no host)', platform: 'SSH', actions: ['terminal', 'editor', 'files', ...(c.agentCommand ? ['agent'] : [])] }];
  },
  // Runs on every create/update: a submitted key must be a real, strong private key that the
  // passphrase opens. Only its type and fingerprint are kept in (non-secret) config.
  async validate({ config, secrets, stored, owner, access, previous = {} }) {
    // Only the owner picks which of their saved keys a connection uses, and only one of their own.
    if ('keyRef' in config && (config.keyRef || '') !== (previous.keyRef || '')) {
      if (access !== 'owner') throw Object.assign(new Error('Only the owner can choose the saved key for this connection.'), { status: 403 });
      if (config.keyRef && !vault.list(owner).some((k) => k.id === config.keyRef)) throw Object.assign(new Error('That saved key does not exist.'), { status: 400 });
    }
    if (secrets.privateKey) {
      const info = inspectKey(secrets.privateKey, secrets.passphrase ?? stored.passphrase);
      return { config: { keyInfo: { type: info.type, bits: info.bits, fingerprint: info.fingerprint, encrypted: info.encrypted, generated: false, addedAt: Date.now() } } };
    }
    if (secrets.passphrase && stored.privateKey) inspectKey(stored.privateKey, secrets.passphrase); // a new passphrase must open the stored key
    return {};
  },
  // Key management for owners and managers. Nothing here returns the private key.
  async action(ctx, name) {
    if (!['owner', 'manage'].includes(ctx.access)) throw Object.assign(new Error('Only the owner or a manager can change this connection’s key.'), { status: 403 });
    if (name === 'key-generate') {
      const k = generateKey(`webdesk-${ctx.upstream.name}`);
      await ctx.saveSecrets({ privateKey: k.privateKey, passphrase: '' });
      await ctx.saveConfig({ keyInfo: { ...k.info, generated: true, addedAt: Date.now(), publicKey: k.publicKey } });
      ctx.log('generated a new ed25519 key');
      return { publicKey: k.publicKey, keyInfo: k.info };
    }
    if (name === 'key-remove') {
      await ctx.saveSecrets({ privateKey: '', passphrase: '' });
      await ctx.saveConfig({ keyInfo: null });
      ctx.log('removed the private key');
      return { ok: true };
    }
    throw Object.assign(new Error('Unknown action'), { status: 404 });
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
    if (action === 'editor') return serveEditor(ctx, ws, conn);
    if (action === 'agent') {
      const cmd = agentCommand(ctx.upstream.config);
      if (!cmd) { send(ws, { t: 'error', message: 'No agent command is set for this connection.' }); return ws.close(1000); }
      return terminal(ctx, ws, conn, query, cmd);
    }
    return terminal(ctx, ws, conn, query);
  },
};

export default function setup(webdesk) {
  webdesk.protocol(adapter);
  // Key manager: /api/plugins/ssh/keys[...] (the signed-in user's own keys only).
  const noShared = (c) => { if (c.publicMode) throw Object.assign(new Error('Manage SSH keys on your own device, not a shared computer.'), { status: 403 }); };
  webdesk.route('GET', '/keys', (c) => vault.list(c.user));
  webdesk.route('POST', '/keys/import', (c, b) => { noShared(c); return vault.importKey(c.user, b); });
  webdesk.route('POST', '/keys/generate', (c, b) => { noShared(c); return vault.generate(c.user, b); });
  webdesk.route('POST', '/keys/rename', (c, b) => vault.rename(c.user, b));
  webdesk.route('POST', '/keys/delete', (c, b) => { noShared(c); return vault.remove(c.user, b); });
}
