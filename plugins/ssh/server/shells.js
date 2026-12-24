// Terminals that outlive the browser. The SSH channel belongs to the gateway, not to a WebSocket: when the
// browser goes away the program keeps running, and a copy of its screen is kept here, so the next browser gets
// exactly what was there (colors, scrollback, full-screen programs). They end when the program does, when the
// user ends them, after the time set in the plugin's settings, or when the user loses access to the connection.
// They live in memory: restarting webdesk ends them.
//
//   browser -> gateway: binary = input; {t:'resize', cols, rows} | {t:'shells'} | {t:'end', id?} | {t:'ping'}, answered with {t:'pong'}
//   gateway -> browser: binary = output; {t:'ready', id, recording, restored, gone} | {t:'screen', data} | {t:'shells', list}
//                       {t:'exit', code, signal} | {t:'lost'} (the host is gone) | {t:'taken'} (opened in another browser)
//   ?shell=<id> opens that one, ?shell=new a new one; without it, the last one nobody is looking at, or a new one.
import crypto from 'node:crypto';
import serialize from '@xterm/addon-serialize';
import unicode11 from '@xterm/addon-unicode11';
import headless from '@xterm/headless';
import { sessionAlive } from '#server/auth/sessions.js';
import { Upstreams, Users } from '#server/core/store.js';
import * as hooks from '#server/core/hooks.js';
import * as recorder from '#server/core/record.js';
import { send } from './connect.js';

const SCROLLBACK = 2000, MAX_PER_USER = 20;
const BEHIND = 1 << 20, SLOW_BROWSER = 8 << 20, AWAY_PER_SECOND = 4 << 20; // when to make the host wait, in bytes
const shells = new Map(); // id -> shell
let keepHours = () => 24;
export const setKeepHours = (fn) => { keepHours = fn; };

const between = (v, lo, hi, d) => Math.min(hi, Math.max(lo, Number(v) || d));
export const sizeOf = (q) => ({ cols: between(q.get('cols'), 10, 500, 100), rows: between(q.get('rows'), 4, 300, 30) });

/** Shells this web session may see: the user's own. One that needed a typed password stays with the session that typed it. */
const mine = (ctx, kind) => [...shells.values()].filter((s) => s.user === ctx.session.user && s.upstream === ctx.upstream.id && (!kind || s.kind === kind) && (!s.session || s.session === ctx.session.csrf));
/** How many terminals are running on this connection. */
export const running = (ctx) => mine(ctx, 'terminal').length;
const listOf = (ctx, ws) => mine(ctx, 'terminal').sort((a, b) => a.started - b.started).map((s) => ({ id: s.id, title: s.title, started: s.started, used: s.used, open: !!s.ws, here: s.ws === ws }));

/** Continue a running shell, if one was asked for or is waiting. Returns 'resumed', 'gone' (the asked one ended) or ''. */
export function resume(ctx, ws, query, kind) {
  const want = query.get('shell') || '';
  if (want === 'new') return '';
  const all = mine(ctx, kind), s = want ? all.find((x) => x.id === want) : all.filter((x) => !x.ws).sort((a, b) => b.used - a.used)[0];
  if (s) { s.attach(ctx, ws, sizeOf(query), { restored: true }); return 'resumed'; }
  return want ? 'gone' : '';
}
export function checkRoom(ctx) {
  if ([...shells.values()].filter((s) => s.user === ctx.session.user).length >= MAX_PER_USER) throw new Error(`You have ${MAX_PER_USER} terminals running. End one first.`);
}

/** Take over a new SSH channel, and show it to ws. asked: the user typed a password for it. */
export function start(ctx, ws, { conn, stream, kind, size, asked, gone }) {
  const screen = new headless.Terminal({ ...size, scrollback: SCROLLBACK, allowProposedApi: true }), saver = new serialize.SerializeAddon();
  screen.loadAddon(saver); screen.loadAddon(new unicode11.Unicode11Addon()); screen.unicode.activeVersion = '11'; // as in the browser
  // Recorded (output only, never keystrokes) when the admin turned terminal recording on.
  const rec = recorder.terminal(ctx, { device: kind === 'agent' ? 'agent' : 'shell', ...size, title: `${ctx.upstream.config.username || ''}@${ctx.upstream.config.host || ctx.upstream.name}` });
  const s = { id: crypto.randomBytes(9).toString('base64url'), user: ctx.session.user, upstream: ctx.upstream.id, kind, session: asked ? ctx.session.csrf : null, started: Date.now(), used: Date.now(), title: '', ws: null };
  let waiting = null; // output that arrives while the screen is being copied for a new browser
  let behind = 0, paused = false, timer = null, second = 0, spent = 0, over = false, exit = null;

  // Make the host wait when this process or the browser can't keep up, or when a program floods a screen nobody sees.
  const flow = () => {
    clearTimeout(timer);
    if (over) return;
    if (Date.now() - second > 1000) { second = Date.now(); spent = 0; }
    const full = behind > BEHIND || (s.ws ? s.ws.bufferedAmount > SLOW_BROWSER : spent > AWAY_PER_SECOND);
    if (full !== paused) { paused = full; if (full) stream.pause(); else stream.resume(); }
    if (full) timer = setTimeout(flow, 50).unref();
  };
  const show = (ws2, d) => { if (ws2?.readyState === 1) ws2.send(d, { binary: true }); };
  const output = (d) => {
    rec?.output(d); behind += d.length; spent += d.length;
    screen.write(d, () => { behind -= d.length; });
    if (waiting) waiting.push(d); else show(s.ws, d);
    flow();
  };
  stream.on('data', output); stream.stderr.on('data', output);

  // The serializer leaves these two out: how mouse clicks are reported, and a hidden cursor.
  const modes = { 1006: false, 25: true };
  for (const [final, on] of [['h', true], ['l', false]]) screen.parser.registerCsiHandler({ prefix: '?', final }, (p) => { for (const x of p) if (x in modes) modes[x] = on; return false; });
  screen.parser.registerEscHandler({ final: 'c' }, () => { modes[1006] = false; modes[25] = true; return false; });
  screen.onTitleChange((x) => { s.title = String(x).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120); });
  screen.onData((d) => { if (!s.ws && !over) stream.write(d); }); // answers a program's questions while no browser can

  const resize = ({ cols, rows }) => { if (cols === screen.cols && rows === screen.rows) return; screen.resize(cols, rows); stream.setWindow(rows, cols, 0, 0); rec?.resize(cols, rows); };

  s.attach = (c, next, size2, { restored = false, gone: lost = false } = {}) => {
    const old = s.ws;
    s.ws = next; s.used = Date.now(); waiting = [];
    if (old && old !== next) { send(old, { t: 'taken' }); old.close(4410, 'Opened in another browser'); }
    resize(size2);
    screen.write('', () => { // everything before this point is on the screen now
      if (s.ws !== next || over) return;
      send(next, { t: 'ready', id: s.id, recording: !!rec, restored, gone: lost });
      if (restored) send(next, { t: 'screen', data: saver.serialize({ scrollback: SCROLLBACK }) + (modes[1006] ? '\x1b[?1006h' : '') + (modes[25] ? '' : '\x1b[?25l') });
      for (const d of waiting) show(next, d);
      waiting = null;
    });
    next.on('message', (d, bin) => {
      if (over || s.ws !== next) return;
      if (bin) { stream.write(d); return; }
      let m; try { m = JSON.parse(d); } catch { return; }
      if (m.t === 'ping') send(next, { t: 'pong' });
      else if (m.t === 'resize') resize({ cols: between(m.cols, 10, 500, 100), rows: between(m.rows, 4, 300, 30) });
      else if (m.t === 'shells') send(next, { t: 'shells', list: listOf(c, next) });
      else if (m.t === 'end') { mine(c).find((x) => x.id === (m.id || s.id))?.end(); if (m.id && m.id !== s.id) send(next, { t: 'shells', list: listOf(c, next) }); }
    });
    next.on('close', () => { if (s.ws !== next) return; s.ws = null; waiting = null; s.used = Date.now(); if (!keepHours()) s.end(); else flow(); });
    flow();
  };
  const finish = () => {
    if (over) return;
    shells.delete(s.id);
    screen.write('', () => {
      if (over) return; over = true;
      clearTimeout(timer); rec?.close();
      for (const d of waiting || []) show(s.ws, d);
      if (s.ws) { send(s.ws, exit ? { t: 'exit', ...exit } : { t: 'lost' }); s.ws.close(1000); }
      try { conn.end(); } catch { /* already closed */ }
      screen.dispose();
    });
  };
  s.end = () => { exit ||= { code: null }; shells.delete(s.id); try { stream.close(); } catch { /* closed */ } finish(); };
  stream.on('exit', (code, signal) => { exit = { code, signal }; });
  stream.on('close', finish); conn.on('close', finish);

  shells.set(s.id, s);
  s.attach(ctx, ws, size, { gone });
  return s;
}

// ---- ending what should not go on ----
export function sweep(now = Date.now()) {
  const keep = keepHours() * 3_600_000;
  for (const s of [...shells.values()]) {
    const access = Users.get(s.user) && Upstreams.get(s.upstream, s.user);
    if (!access || (!s.ws && now - s.used > keep) || (s.session && !sessionAlive(s.session))) s.end();
  }
}
export function endAll() { for (const s of [...shells.values()]) s.end(); }
setInterval(sweep, 30_000).unref();
hooks.on('auth.logout', ({ user, all }) => { for (const s of [...shells.values()]) if (s.user === user && (all || (s.session && !sessionAlive(s.session)))) s.end(); }, 'ssh');
hooks.on('upstream.delete', () => sweep(), 'ssh');
hooks.on('user.remove', () => sweep(), 'ssh');
hooks.on('upstream.update', () => sweep(), 'ssh');
