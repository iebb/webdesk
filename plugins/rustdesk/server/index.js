// RustDesk: one upstream = one self-hosted RustDesk server (hbbs/hbbr, OSS or Pro).
// The browser runs the CortenDesk TypeScript client (AGPL-3.0, vendored under
// plugins/rustdesk/public/vendor/rdclient). Its ID and relay WebSockets go through this gateway
// (/ws/proxy/<upstream>/id|relay), so every RustDesk server stays internal and only 443
// is exposed. Device passwords stay here: the client asks /x/rd-hash for
// h1 = SHA256(password || salt) and never sees the password itself.
import crypto from 'node:crypto';
import { WebSocket } from 'ws';

// Lines: "<peer id> | <alias> | <password>"  (alias and password optional)
function peers(secrets) {
  return String(secrets.peers || '').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => {
    const [id, alias, ...pw] = l.split('|').map((x) => x.trim());
    return { id: id.replace(/\s+/g, ''), alias: alias || '', password: pw.join('|') };
  }).filter((p) => /^[A-Za-z0-9_\-@.]{3,64}$/.test(p.id));
}

function backendUrl(cfg, name) {
  const host = name === 'relay' ? cfg.relayHost || cfg.idHost : cfg.idHost;
  const port = name === 'relay' ? cfg.relayWsPort || 21119 : cfg.idWsPort || 21118;
  if (!host || !/^[A-Za-z0-9.:[\]-]{1,253}$/.test(host)) return null;
  if (cfg.wsPath && !/^\/[\w/.-]{0,100}$/.test(cfg.wsPath)) return null;
  if (process.env.WEBDESK_RUSTDESK_ALLOW_LOCAL !== '1' && /^(localhost|127\.|0\.|169\.254\.|\[?::1?\]?$|\[?fe[89ab])/i.test(host)) return null; // never the gateway's own host
  return `${cfg.tls ? 'wss' : 'ws'}://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}${cfg.wsPath && name === 'id' ? cfg.wsPath : ''}`;
}

const hashCalls = new Map(); // user -> recent rd-hash timestamps
const adapter = {
  kind: 'rustdesk',
  icon: "M3 4.5h18v12H3zM8.5 20h7M12 16.5V20M9 11a3 3 0 0 1 5.4-1.8M15 10a3 3 0 0 1-5.4 1.8M14.6 7.4v1.9h-1.9M9.4 13.6v-1.9h1.9",
  category: 'desktop', monogram: 'RD', shortLabel: 'RustDesk', order: 20,
  label: 'RustDesk server',
  description: 'Your own RustDesk ID/relay server and its devices.',
  // The same frame shows CortenDesk's desktop or its terminal page (terminal needs RustDesk 1.4.1+ on the device).
  actions: { desktop: 'viewer.js', terminal: 'viewer.js' },
  fields: [
    { key: 'idHost', label: 'ID server (hbbs) host, reachable from the gateway', type: 'text', required: true },
    { key: 'idWsPort', label: 'hbbs WebSocket port', type: 'number', default: 21118 },
    { key: 'relayHost', label: 'Relay (hbbr) host (blank = same)', type: 'text' },
    { key: 'relayWsPort', label: 'hbbr WebSocket port', type: 'number', default: 21119 },
    { key: 'tls', label: 'Backend uses TLS (wss)', type: 'checkbox' },
    { key: 'serverKey', label: 'Server public key (id_ed25519.pub)', type: 'text', required: true },
    { key: 'peers', label: 'Devices: one per line "id | alias | password"', type: 'textarea', secret: true },
  ],
  async listDevices(ctx) {
    return peers(ctx.secrets).map((p) => ({ id: p.id, name: p.alias || p.id, platform: 'RustDesk', meta: { hasPassword: !!p.password } }));
  },
  async viewerConfig(ctx, deviceId, req, mode) {
    const p = peers(ctx.secrets).find((x) => x.id === deviceId);
    const proto = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted ? 'wss' : 'ws';
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const base = `${proto}://${host}/ws/proxy/${ctx.upstream.id}`;
    const direct = new URL(req.url, 'http://x').searchParams.get('path') === 'direct';
    return {
      rd: {
        peerId: deviceId,
        serverKeyB64: ctx.upstream.config.serverKey || '',
        wsIdUrl: `${base}/id`,
        wsRelayUrl: `${base}/relay`,
        myId: 'web' + crypto.randomInt(1e8, 1e9),
        myName: 'webremote',
        // Direct: offer RustDesk 1.5+ WebRTC ("" = public STUN servers). The client races it against the
        // relay through this gateway and uses the relay when the device or network can't do it.
        ...(direct ? { webrtc: { iceServers: '' } } : {}),
        addressBook: { url: `/api/upstreams/${ctx.upstream.id}/x/rd-hash`, csrfToken: ctx.session.csrf, available: !!p?.password },
      },
      publicMode: ctx.session.publicMode,
      mode: mode === 'terminal' ? 'terminal' : 'desktop',
    };
  },
  paths: { default: 'server' },
  // People a connection is shared with ('use') need the login hash to connect at all.
  sharedActions: ['rd-hash'],
  async action(ctx, name, body) {
    if (name !== 'rd-hash') throw Object.assign(new Error('Unknown action'), { status: 404 });
    const p = peers(ctx.secrets).find((x) => x.id === String(body?.id || ''));
    const salt = String(body?.salt || '');
    const now = Date.now(); hashCalls.set(ctx.session.user, (hashCalls.get(ctx.session.user) || []).filter((t) => t > now - 60_000).concat(now));
    if (hashCalls.get(ctx.session.user).length > 30) throw Object.assign(new Error('Too many requests'), { status: 429 });
    if (!p?.password || salt.length < 8 || salt.length > 256) throw Object.assign(new Error('No password stored for this device'), { status: 404 });
    ctx.log(`issued login hash for one device`);
    return { hash: crypto.createHash('sha256').update(p.password).update(salt).digest('hex') };
  },
  async wsProxy(ctx, ws, { name }) {
    const url = (name === 'id' || name === 'relay') && backendUrl(ctx.upstream.config, name);
    if (!url) { ws.close(4404, 'Unknown endpoint'); return; }
    const up = new WebSocket(url, { handshakeTimeout: 10_000, maxPayload: 64 << 20, rejectUnauthorized: process.env.WEBREMOTE_RUSTDESK_INSECURE_TLS !== '1' });
    const queue = [];
    let open = false;
    ws.on('message', (d, bin) => { if (open) up.send(d, { binary: bin }); else if (queue.length < 256) queue.push([d, bin]); });
    up.on('open', () => { open = true; for (const [d, bin] of queue.splice(0)) up.send(d, { binary: bin }); });
    up.on('message', (d, bin) => { if (ws.readyState === 1) ws.send(d, { binary: bin }); });
    const end = (code, why) => { try { up.close(); } catch {} if (ws.readyState <= 1) ws.close(code, why); };
    up.on('close', () => end(1000, ''));
    up.on('error', (e) => { ctx.log(`${name} backend error`, e.code || e.message); end(1011, 'RustDesk server unreachable'); });
    ws.on('close', () => { try { up.terminate(); } catch {} });
  },
};

export default function setup(webdesk) { webdesk.protocol(adapter); }
