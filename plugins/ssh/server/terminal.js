// Opening a terminal: a shell, or the agent command in tmux. shells.js keeps it running from then on.
import { connect, send } from './connect.js';
import { sq } from './quote.js';
import * as shells from './shells.js';

export function agentCommand(cfg) {
  const cmd = String(cfg.agentCommand || '').trim();
  if (!cmd) return null;
  const name = String(cfg.agentSession || 'webdesk').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'webdesk';
  const cd = cfg.agentDir ? `cd ${sq(cfg.agentDir)} && ` : '';
  // Attach to (or create) the tmux session; without tmux, just run the agent.
  return `${cd}if command -v tmux >/dev/null 2>&1; then exec tmux new-session -A -s ${sq(name)} ${sq(cmd)}; else echo '[webdesk] tmux not found: the agent stops when webdesk restarts.'; exec sh -lc ${sq(cmd)}; fi`;
}

/** kind: 'terminal' | 'agent'. Continues a running terminal, or connects and starts one. */
export async function terminal(ctx, ws, query, kind) {
  const fail = (message) => { send(ws, { t: 'error', message }); if (ws.readyState <= 1) ws.close(1000); };
  const command = kind === 'agent' ? agentCommand(ctx.upstream.config) : null;
  if (kind === 'agent' && !command) return fail('No agent command is set for this connection.');
  const was = shells.resume(ctx, ws, query, kind);
  if (was === 'resumed') return;
  let conn; try { shells.checkRoom(ctx); conn = await connect(ctx, ws); } catch (e) { return fail(e.message); }
  ctx.log(`ssh ready (${kind})`);
  const size = shells.sizeOf(query), pty = { term: 'xterm-256color', ...size };
  const opened = (err, stream) => {
    if (!err && ws.readyState <= 1) return shells.start(ctx, ws, { conn, stream, kind, size, asked: conn.asked, gone: was === 'gone' });
    conn.end();
    if (err) fail('Could not open a shell: ' + err.message);
  };
  if (command) conn.exec(command, { pty }, opened); else conn.shell(pty, opened);
}
