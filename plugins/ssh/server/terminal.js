// The terminal, and the agent command that runs in tmux.
import * as recorder from '#server/core/record.js';
import { send } from './connect.js';

// Single-quote for a POSIX shell.
export const sq = (x) => `'${String(x).replace(/'/g, `'\\''`)}'`;
export function agentCommand(cfg) {
  const cmd = String(cfg.agentCommand || '').trim();
  if (!cmd) return null;
  const name = String(cfg.agentSession || 'webdesk').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'webdesk';
  const cd = cfg.agentDir ? `cd ${sq(cfg.agentDir)} && ` : '';
  // Attach to (or create) the tmux session; without tmux, just run the agent.
  return `${cd}if command -v tmux >/dev/null 2>&1; then exec tmux new-session -A -s ${sq(name)} ${sq(cmd)}; else echo '[webdesk] tmux not found: the agent stops when you close this tab.'; exec sh -lc ${sq(cmd)}; fi`;
}

export async function terminal(ctx, ws, conn, query, command) {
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
