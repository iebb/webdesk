// Containers on an SSH host, through its docker command: list, start, stop, restart, logs, and a shell inside.
//   browser -> gateway: {t:'list'} | {t:'act', id, act: 'start' | 'stop' | 'restart'} | {t:'logs' | 'shell', id, n, cols, rows}
//                       {t:'resize', cols, rows} | {t:'close'}; binary = keys for the shell
//   gateway -> browser: {t:'ready'} | {t:'list', items} | {t:'stats', items} | {t:'none', why: 'missing' | 'denied' | 'off' | 'other', detail}
//                       {t:'acted', id, act, message} (message: what went wrong, or '') | {t:'end', n, code}
//                       binary = output of the logs or shell; its first byte is the n they were asked with
import * as recorder from '#server/core/record.js';
import { send } from './connect.js';
import { sq } from './quote.js';
import { exec } from './tools.js';

const ID = /^[a-f0-9]{12,64}$/, ACTS = ['start', 'stop', 'restart'], LOG_LINES = 1000, SLOW_BROWSER = 4 << 20;
const PATHS = ': webdesk-docker; export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:/snap/bin"; ';
const sh = (script) => `sh -c ${sq(PATHS + script)}`;
// Some users need sudo for docker. Use it when it doesn't ask for a password.
const FIND = `command -v docker >/dev/null 2>&1 || { echo missing; exit; }
if E=$(docker version -f ok 2>&1); then echo docker; elif sudo -n docker version >/dev/null 2>&1; then echo sudo -n docker; else echo "error $E"; fi`;

const lines = (text) => String(text).split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((x) => x && typeof x === 'object');
const label = (c, name) => new RegExp(`(?:^|,)com\\.docker\\.compose\\.${name}=([^,]*)`).exec(c.Labels || '')?.[1] || '';
/** docker ps --format json -> what the browser shows, grouped by Compose project. */
export function containers(text) {
  return lines(text).filter((c) => ID.test(c.ID || '')).map((c) => {
    const status = String(c.Status || ''), state = String(c.State || (/^Up/.test(status) ? 'running' : 'exited')).toLowerCase();
    return { id: c.ID, name: String(c.Names || '').split(',')[0], image: String(c.Image || '').replace(/@sha256:[a-f0-9]+$/, ''), state, status, bad: /\(unhealthy\)/.test(status) || state === 'dead' || state === 'restarting',
      ports: [...new Set(String(c.Ports || '').split(/,\s*/).map((p) => /(?:^|:)(\d+(?:-\d+)?)->/.exec(p)?.[1]).filter(Boolean))], project: label(c, 'project'), service: label(c, 'service') };
  }).sort((a, b) => !a.project - !b.project || a.project.localeCompare(b.project) || (a.service || a.name).localeCompare(b.service || b.name));
}
const UNIT = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, TIB: 1024 ** 4 };
const bytes = (s) => { const m = /^([\d.]+)\s*([KMGT]?i?B)$/i.exec(String(s).trim()); return m ? Math.round(Number(m[1]) * UNIT[m[2].toUpperCase()]) : null; };
/** docker stats --format json -> { <short id>: { cpu (% of one core), mem, limit } } */
export const stats = (text) => Object.fromEntries(lines(text).map((s) => { const [mem, limit] = String(s.MemUsage || '').split('/'); return [String(s.ID || s.Container || '').slice(0, 12), { cpu: Number.parseFloat(s.CPUPerc) || 0, mem: bytes(mem), limit: bytes(limit) }]; }));
export function whyNot(text) {
  if (/^missing/.test(text)) return { why: 'missing', detail: '' };
  const detail = text.replace(/^error /, '').trim().slice(0, 400);
  return { why: /permission denied/i.test(detail) ? 'denied' : /cannot connect to the docker daemon|daemon running/i.test(detail) ? 'off' : 'other', detail };
}

export function serveDocker(ctx, ws, conn) {
  let docker = '', listing = false, again = false, open = null; // open: the logs or shell shown now
  const between = (v, lo, hi, d) => Math.min(hi, Math.max(lo, Number(v) || d));
  const ask = async (command, timeoutS = 30) => { const r = await exec(conn, sh(command), { timeoutS }); if (r.exit_code) throw new Error((r.stderr || r.stdout).trim().slice(0, 600) || `docker ended with code ${r.exit_code}`); return r.stdout; };

  /** changed: something was just done, so an answer that is already on its way is too old. */
  async function list(changed) {
    if (listing) { again ||= !!changed; return; }
    listing = true;
    try {
      if (!docker) { const found = (await ask(FIND)).trim(); if (!/^(sudo -n )?docker$/.test(found)) return send(ws, { t: 'none', ...whyNot(found) }); docker = found; }
      const items = containers(await ask(`${docker} ps -a --no-trunc --format "{{json .}}"`));
      send(ws, { t: 'list', items });
      if (items.some((c) => c.state === 'running')) send(ws, { t: 'stats', items: stats(await ask(`${docker} stats --no-stream --format "{{json .}}"`)) }); // takes a second or two
    } catch (e) { docker = ''; send(ws, { t: 'none', ...whyNot('error ' + e.message) }); }
    finally { listing = false; if (again && ws.readyState === 1) { again = false; list(); } }
  }
  async function act(id, verb) {
    ctx.log(`docker ${verb} ${id.slice(0, 12)}`);
    let message = ''; try { await ask(`${docker} ${verb} ${id}`, 120); } catch (e) { message = e.message; }
    send(ws, { t: 'acted', id, act: verb, message }); list(true);
  }
  function close() { const o = open; open = null; o?.rec?.close(); try { o?.stream?.close(); } catch { /* ended */ } }
  function show(m, shell) {
    close();
    const mine = open = { n: m.n & 255, shell, stream: null, rec: null }, size = { cols: between(m.cols, 10, 500, 100), rows: between(m.rows, 4, 300, 30) };
    const command = shell ? `${docker} exec -it ${m.id} sh -c "command -v bash >/dev/null 2>&1 && exec bash || exec sh"` : `${docker} logs --tail ${LOG_LINES} -f ${m.id}`;
    // Logs get a terminal too: closing it ends "docker logs -f" on the host, which otherwise waits there for the next line.
    conn.exec(sh('exec ' + command), { pty: { term: 'xterm-256color', ...size } }, (err, s) => {
      if (err) return send(ws, { t: 'end', n: mine.n, code: null });
      if (open !== mine) return s.close();
      mine.stream = s;
      if (shell) mine.rec = recorder.terminal(ctx, { device: 'container', ...size, title: `${String(m.name || m.id).slice(0, 80)} · ${ctx.upstream.name}` });
      const head = Buffer.from([mine.n]);
      const out = (d) => {
        mine.rec?.output(d);
        if (open !== mine || ws.readyState !== 1) return;
        ws.send(Buffer.concat([head, d]), { binary: true });
        if (ws.bufferedAmount > SLOW_BROWSER) { s.pause(); const t = setInterval(() => { if (ws.readyState !== 1 || ws.bufferedAmount < SLOW_BROWSER / 4) { clearInterval(t); s.resume(); } }, 50); }
      };
      s.on('data', out); s.stderr.on('data', out);
      let code = null; s.on('exit', (c) => { code = c ?? null; });
      s.on('close', () => { mine.rec?.close(); if (open === mine) { open = null; send(ws, { t: 'end', n: mine.n, code }); } });
    });
  }

  ws.on('close', close);
  ws.on('message', (d, bin) => {
    if (bin) { if (open?.shell) open.stream?.write(d); return; }
    let m; try { m = JSON.parse(d); } catch { return; }
    if (m.t === 'list') return void list();
    if (m.t === 'close') return close();
    if (m.t === 'resize') { const [r, c] = [between(m.rows, 4, 300, 30), between(m.cols, 10, 500, 100)]; open?.stream?.setWindow(r, c, 0, 0); open?.rec?.resize(c, r); return; }
    if (!docker || !ID.test(m.id || '')) return;
    if (m.t === 'act' && ACTS.includes(m.act)) return void act(m.id, m.act);
    if (m.t === 'logs' || m.t === 'shell') show(m, m.t === 'shell');
  });
  send(ws, { t: 'ready' });
  list();
}
