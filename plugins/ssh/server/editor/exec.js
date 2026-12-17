// Running commands on the host for the editor, with a time limit, an output cap and a few at a time.
const T_SHORT = 60_000;
export const T_LONG = 300_000;

export function makeExec(conn) {
  // At most a few exec channels at once: sshd's MaxSessions is usually 10 and SFTP holds one.
  let running = 0; const queue = [];
  const slot = () => new Promise((r) => { if (running < 4) { running++; r(); } else queue.push(r); });
  const release = () => { const n = queue.shift(); if (n) n(); else running--; };

  async function exec(cmd, { stdin, timeout = T_SHORT, max = 8 << 20, onProgress } = {}) {
    await slot();
    try {
      return await new Promise((resolve, reject) => {
        conn.exec(cmd, (e, s) => {
          if (e) return reject(new Error('Could not run a command on the host: ' + e.message));
          const out = []; let n = 0, truncated = false, errText = '', code = null, timedOut = false;
          const timer = setTimeout(() => { timedOut = true; try { s.signal('KILL'); } catch {} try { s.close(); } catch {} }, timeout);
          s.on('data', (d) => {
            if (truncated) return;
            if (n + d.length > max) { out.push(d.subarray(0, max - n)); n = max; truncated = true; try { s.close(); } catch {} return; }
            out.push(d); n += d.length;
          });
          s.stderr.on('data', (d) => { const t = d.toString(); if (errText.length < 65536) errText += t; onProgress?.(t); });
          s.on('exit', (c) => { code = c; });
          s.on('close', () => {
            clearTimeout(timer);
            if (timedOut) return reject(new Error(`Timed out after ${timeout / 1000}s`));
            resolve({ code: truncated && code == null ? 0 : code, stdout: Buffer.concat(out), stderr: errText, truncated });
          });
          if (stdin != null) s.end(stdin); else s.end();
        });
      });
    } finally { release(); }
  }
  return exec;
}
