// Running commands, and the agent (MCP) tools.
import { connect } from './connect.js';
import { sq } from './terminal.js';

const CAP = 200 * 1024;
export async function withConn(ctx, fn) {
  const conn = await connect(ctx, null);
  try { return await fn(conn); } finally { try { conn.end(); } catch {} }
}
export function exec(conn, command, { timeoutS = 120, stdin } = {}) {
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

export const tools = [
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
