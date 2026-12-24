// SSH plugin: a real terminal (xterm.js) and an SFTP file browser over the gateway's SSH client
// (ssh2, pure JS). One upstream = one SSH host. Credentials stay on the gateway unless the user
// types a password per session (never stored). Host keys are pinned: trusted on first use after
// the user confirms the SHA256 fingerprint; any later change is refused.
//
// Browser <-> gateway on /ws/session/<upstream>/<device>?mode=terminal|files
//   both modes, gateway -> browser JSON:
//     {t:'hostkey', fingerprint, host} | {t:'prompt', name, instructions, prompts:[{prompt, echo}]} | {t:'ready', home?} | {t:'error', message}
//   both modes, browser -> gateway JSON: {t:'trust', accept} | {t:'answers', answers:[...]}
//   terminal: see shells.js; it keeps running when the browser goes away
//   agent: like terminal, but runs the connection's agent command inside a named tmux session
//          (so Claude Code, Codex, Orca, Goose, Aider... keep running after the tab closes)
//   files: see sftp.js; monitor: see monitor.js; preview: see preview.js; docker: see docker.js
import * as previews from '#server/previews/address.js';
import { reachable } from '#server/services/probe.js';
import { connect, send } from './connect.js';
import { serveDocker } from './docker.js';
import { serveEditor } from './editor/index.js';
import { checkJump, jumpContexts } from './jump.js';
import { generateKey, inspectKey } from './keys.js';
import { serveMonitor, watchHost } from './monitor.js';
import { servePreview } from './preview.js';
import { serveSftp } from './sftp.js';
import { endAll, running, setKeepHours } from './shells.js';
import { terminal } from './terminal.js';
import { exec, tools, withConn } from './tools.js';
import * as vault from './vault.js';

let keepHours = () => 24; // from the plugin's settings
const adapter = {
  /** For other plugins (via webdesk.connection): run one command on this host. Host key must be pinned. */
  async runCommand(ctx, command, opts = {}) { return withConn(ctx, (conn) => exec(conn, command, opts)); },
  /** For alerts: { sample(), close() } over a connection that stays open. Needs a stored sign-in and a trusted host key. */
  async watch(ctx) { const conn = await connect(ctx, null); try { return await watchHost(conn); } catch (e) { conn.end(); throw e; } },
  kind: 'ssh',
  icon: "M4 4.5h16a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18V6A1.5 1.5 0 0 1 4 4.5zM6.5 9.5l3 2.5-3 2.5M11.5 15h5",
  category: 'server', monogram: 'SSH', shortLabel: 'SSH', order: 40, single: true,
  tools,
  label: 'SSH host',
  description: 'A real terminal and an SFTP file browser on any SSH server.',
  actions: { terminal: 'terminal.js', editor: { viewer: 'editor.js', label: 'Editor', icon: 'code' }, files: 'files.js', agent: { viewer: 'terminal.js', label: 'Agent', icon: 'agent' }, monitor: { viewer: 'monitor.js', label: 'Monitor', icon: 'activity' }, preview: { viewer: 'preview.js', label: 'Preview', icon: 'globe' }, docker: { viewer: 'docker.js', label: 'Containers', icon: 'boxes' } },
  fields: [
    { key: 'host', label: 'Host', type: 'text', required: true },
    { key: 'port', label: 'Port', type: 'number', default: 22 },
    { key: 'username', label: 'Username', type: 'text', required: true },
    { key: 'password', label: 'Password (blank = ask each time)', type: 'password', secret: true },
    { key: 'privateKey', label: 'Private key', type: 'sshkey', secret: true },
    { key: 'keyRef', label: 'Saved key', type: 'hidden' },
    { key: 'passphrase', label: 'Key passphrase', type: 'password', secret: true },
    { key: 'jump', label: 'Jump host (optional)', type: 'connection', kind: 'ssh', need: 'owner' },
    { key: 'hostKey', label: 'Pinned host key (SHA256:…, learned on first connect)', type: 'text' },
    { key: 'agentCommand', label: 'Agent command (optional): claude, codex, orca, goose, aider…', type: 'text' },
    { key: 'agentDir', label: 'Agent working directory', type: 'text' },
    { key: 'agentSession', label: 'tmux session name', type: 'text', default: 'webdesk' },
  ],
  async listDevices(ctx) {
    const c = ctx.upstream.config;
    // Behind a jump host only the first hop can be probed from here.
    let first = c; try { first = jumpContexts(ctx)[0]?.upstream.config || c; } catch { first = {}; }
    const online = first.host ? await reachable(first.host, Number(first.port) || 22) : false;
    return [{ id: 'shell', online, probed: true, name: c.host ? `${c.username ? c.username + '@' : ''}${c.host}${c.port && c.port !== 22 ? ':' + c.port : ''}` : '(no host)', platform: 'SSH', running: running(ctx), actions: ['terminal', 'editor', 'files', 'monitor', ...(previews.current() || ctx.session.role === 'admin' ? ['preview'] : []), 'docker', ...(c.agentCommand ? ['agent'] : [])] }];
  },
  // Runs on every create/update: a submitted key must be a real, strong private key that the
  // passphrase opens. Only its type and fingerprint are kept in (non-secret) config.
  async validate({ config, secrets, stored, owner, access, previous = {}, id }) {
    checkJump({ config, previous, owner, access, id });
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
  async viewerConfig(ctx, deviceId, req, action) { return { publicMode: ctx.session.publicMode, mode: action, keeps: keepHours() > 0, ...(action === 'preview' ? { previews: !!previews.current() } : {}) }; },
  async wsSession(ctx, ws, { query, action }) {
    if (action === 'files' && ctx.session.publicMode) {
      send(ws, { t: 'error', message: 'File transfer is off on shared computers. Sign in on your own device to browse files.' });
      return ws.close(1000);
    }
    if (action === 'terminal' || action === 'agent') return terminal(ctx, ws, query, action);
    let conn;
    try { conn = await connect(ctx, ws); } catch (e) { send(ws, { t: 'error', message: e.message }); if (ws.readyState <= 1) ws.close(1000); return; }
    if (ws.readyState > 1) return conn.end();
    ws.on('close', () => { try { conn.end(); } catch {} });
    conn.on('close', () => { if (ws.readyState <= 1) ws.close(1000); });
    ctx.log(`ssh ready (${action})`);
    if (action === 'files') return serveSftp(ctx, ws, conn);
    if (action === 'editor') return serveEditor(ctx, ws, conn);
    if (action === 'monitor') return serveMonitor(ctx, ws, conn);
    if (action === 'preview') return servePreview(ctx, ws, conn);
    if (action === 'docker') return serveDocker(ctx, ws, conn);
  },
};

export default function setup(webdesk) {
  webdesk.protocol(adapter);
  webdesk.settings([{ key: 'keepHours', label: 'Keep a terminal running after its tab is closed or the connection drops, for (hours; 0 = end it at once)', type: 'number', default: 24 }]);
  keepHours = () => { const n = Number(webdesk.getSettings().keepHours); return Number.isFinite(n) && n >= 0 ? Math.min(n, 24 * 30) : 24; };
  setKeepHours(() => keepHours());
  webdesk.onTurnOff(endAll);
  // Key manager: /api/plugins/ssh/keys[...] (the signed-in user's own keys only).
  const noShared = (c) => { if (c.publicMode) throw Object.assign(new Error('Manage SSH keys on your own device, not a shared computer.'), { status: 403 }); };
  webdesk.route('GET', '/keys', (c) => vault.list(c.user));
  webdesk.route('POST', '/keys/import', (c, b) => { noShared(c); return vault.importKey(c.user, b); });
  webdesk.route('POST', '/keys/generate', (c, b) => { noShared(c); return vault.generate(c.user, b); });
  webdesk.route('POST', '/keys/rename', (c, b) => vault.rename(c.user, b));
  webdesk.route('POST', '/keys/delete', (c, b) => { noShared(c); return vault.remove(c.user, b); });
}
