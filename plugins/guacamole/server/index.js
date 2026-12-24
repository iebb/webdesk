// RDP / VNC / SSH / Telnet through Apache guacd. One upstream = one target host.
// Target credentials are injected here, server-side; the browser only ever sees
// Guacamole drawing instructions. In public-computer mode clipboard is disabled.
import net from 'node:net';
import * as recorder from '#server/core/record.js';
import { reachable } from '#server/services/probe.js';
import crypto from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';

const GUACD_HOST = process.env.GUACD_HOST || '127.0.0.1';
const GUACD_PORT = Number(process.env.GUACD_PORT || 4822);

// ---------- Guacamole wire format ----------
// Element lengths count Unicode code points, not UTF-16 units or bytes.
const cpLen = (s) => { return [...s].length; };
export const encode = (...el) => el.map((e) => { const s = String(e ?? ''); return `${cpLen(s)}.${s}`; }).join(',') + ';';

// Returns the index just past the last complete instruction in buf (0 if none), and the parsed ones.
export function scan(buf, parse = false) {
  let i = 0, end = 0; const out = [];
  let cur = [];
  for (;;) {
    const dot = buf.indexOf('.', i);
    if (dot < 0) break;
    const len = Number(buf.slice(i, dot));
    if (!Number.isInteger(len) || len < 0 || dot - i > 10) throw new Error('bad guacamole instruction');
    let j = dot + 1, k = 0;
    while (k < len && j < buf.length) { const c = buf.charCodeAt(j); j += c >= 0xd800 && c <= 0xdbff ? 2 : 1; k++; }
    if (k < len || j >= buf.length) break;
    if (parse) cur.push(buf.slice(dot + 1, j));
    const t = buf[j];
    if (t === ',') { i = j + 1; continue; }
    if (t !== ';') throw new Error('bad guacamole terminator');
    i = end = j + 1;
    if (parse) { out.push(cur); cur = []; }
  }
  return { end, instructions: out };
}

function paramsFor(proto, cfg, sec, policy) {
  const p = { hostname: cfg.host, port: cfg.port || { rdp: 3389, vnc: 5900, ssh: 22, telnet: 23 }[proto], username: cfg.username || sec.username, password: sec.password };
  if (proto === 'rdp') Object.assign(p, { domain: cfg.domain, security: cfg.security || 'any', 'ignore-cert': cfg.ignoreCert ? 'true' : 'false', 'resize-method': 'display-update', 'enable-font-smoothing': 'true' });
  if (proto === 'ssh') Object.assign(p, { 'private-key': sec.privateKey, passphrase: sec.passphrase, 'host-key': cfg.hostKey, 'font-size': '12', 'color-scheme': 'gray-black' });
  if (policy.publicMode) Object.assign(p, { 'disable-copy': 'true', 'disable-paste': 'true' });
  // Never let guacd write files on the gateway from a browser session.
  Object.assign(p, { 'enable-drive': 'false', 'enable-sftp': 'false', 'create-recording-path': 'false' });
  if (process.env.WEBREMOTE_RECORDING_DIR) Object.assign(p, { 'recording-path': process.env.WEBREMOTE_RECORDING_DIR, 'recording-name': `${proto}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}` });
  return p;
}

async function tunnel(ctx, ws, { query }, proto) {
  const cfg = ctx.upstream.config, sec = ctx.secrets;
  if (!cfg.host) { ws.close(4400, 'No host configured'); return; }
  const width = clamp(query.get('width'), 320, 7680, 1280), height = clamp(query.get('height'), 240, 4320, 720), dpi = clamp(query.get('dpi'), 48, 400, 96);
  const sock = net.connect(GUACD_PORT, GUACD_HOST);
  const dec = new StringDecoder('utf8');
  let buf = '', ready = false, closed = false, rec = null;
  const close = (code = 1000, why = '') => {
    if (closed) return; closed = true; rec?.close();
    sock.destroy();
    if (ws.readyState <= 1) ws.close(code, why.slice(0, 120));
  };
  sock.setNoDelay(true);
  sock.on('connect', () => sock.write(encode('select', proto)));
  sock.on('error', (e) => { ctx.log('guacd error', e.code || e.message); close(1011, 'Gateway could not reach guacd'); });
  sock.on('close', () => close(1000, 'Remote session ended'));
  sock.on('data', (chunk) => {
    buf += dec.write(chunk);
    try {
      if (!ready) {
        const { end, instructions } = scan(buf, true);
        buf = buf.slice(end);
        for (const [op, ...args] of instructions) {
          if (op === 'args') {
            const values = paramsFor(proto, cfg, sec, ctx.session);
            sock.write(encode('size', width, height, dpi) + encode('audio', 'audio/L16', 'audio/L8') + encode('video') + encode('image', 'image/png', 'image/jpeg', 'image/webp') + encode('timezone', query.get('tz') || 'UTC'));
            sock.write(encode('connect', ...args.map((a) => (a.startsWith('VERSION_') ? 'VERSION_1_5_0' : values[a] ?? ''))));
          } else if (op === 'ready') {
            ready = true;
            rec = recorder.desktop(ctx, { protocol: proto, width, height });
            ws.send(encode('', args[0] || crypto.randomUUID()));
            ctx.log(`session ready ${proto} ${width}x${height}`);
          } else if (op === 'error') {
            ctx.log('guacd refused', args[0]); close(4502, args[0] || 'Connection refused');
          }
        }
        if (!ready) return;
      }
      const { end } = scan(buf);
      if (end > 0) { const out = buf.slice(0, end); rec?.output(out); ws.send(out); buf = buf.slice(end); }
      if (buf.length > 8 << 20) close(1009, 'Instruction too large');
    } catch (e) { ctx.log('protocol error', e.message); close(1002, 'Protocol error'); }
  });
  ws.on('message', (data, isBinary) => {
    if (isBinary || !ready) return;
    const s = data.toString('utf8');
    if (s.startsWith('0.,')) { if (s.startsWith('0.,4.ping,')) ws.send(s); return; } // internal opcodes: echo pings only
    sock.write(s);
  });
  ws.on('close', () => close());
}

const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };

const ICONS = { rdp: "M3.5 4.5h17v15h-17zM3.5 9h17M12 9v10.5M3.5 14.25H12", vnc: "M3 4.5h18v12H3zM8.5 20h7M12 16.5V20M6.5 10.5S8.5 7.5 12 7.5s5.5 3 5.5 3-2 3-5.5 3-5.5-3-5.5-3zM12 11.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2z" };
function make(proto, label, extraFields) {
  return {
    kind: proto,
    icon: ICONS[proto],
    category: 'desktop', monogram: proto.toUpperCase(), shortLabel: proto.toUpperCase(), single: true, probes: true, order: proto === 'rdp' ? 30 : 31,
    label,
    actions: { desktop: 'viewer.js' },
    fields: [
      { key: 'host', label: 'Host', type: 'text', required: true },
      { key: 'port', label: 'Port', type: 'number' },
      { key: 'username', label: 'Username', type: 'text' },
      { key: 'password', label: 'Password', type: 'password', secret: true },
      ...extraFields,
    ],
    async listDevices(ctx) {
      const c = ctx.upstream.config;
      // probed: the status comes from a reachability check, so a miss never blocks trying to connect.
      const online = c.host ? await reachable(c.host, Number(c.port) || (proto === 'rdp' ? 3389 : proto === 'vnc' ? 5900 : 22)) : false;
      return [{ id: 'host', name: c.host ? `${c.host}${c.port ? ':' + c.port : ''}` : '(no host)', online, probed: true, platform: proto.toUpperCase() }];
    },
    async viewerConfig(ctx) { return { protocol: proto, publicMode: ctx.session.publicMode }; },
    wsSession: (ctx, ws, opts) => tunnel(ctx, ws, opts, proto),
  };
}

const ADAPTERS = [
  make('rdp', 'RDP host', [
    { key: 'domain', label: 'Domain', type: 'text' },
    { key: 'security', label: 'Security (any/nla/tls/rdp)', type: 'text', default: 'any' },
    { key: 'ignoreCert', label: 'Ignore certificate errors', type: 'checkbox' },
  ]),
  make('vnc', 'VNC host', []),
];

export default function setup(webdesk) {
  for (const a of ADAPTERS) webdesk.protocol(a);
}
