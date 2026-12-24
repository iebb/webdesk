// A stand-in SSH host for the demo: a real shell, SFTP and git, in a throwaway home folder.
// It accepts any password and runs commands as you, so it only listens on 127.0.0.1. For screenshots only.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import ssh2 from 'ssh2';
import { fakeMonitor } from './fake-monitor.mjs';
import { fakePorts } from './shop-app.mjs';

const { STATUS_CODE: S } = ssh2.utils.sftp;

export async function startHost({ home, port, label, appPort }) {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const hostKey = 'SHA256:' + crypto.createHash('sha256').update(ssh2.utils.parseKey(privateKey).getPublicSSH()).digest('base64').replace(/=+$/, '');
  const rc = path.join(home, '.demorc');
  fs.mkdirSync(path.join(home, '.bin'), { recursive: true }); fs.copyFileSync(new URL('fake-docker.sh', import.meta.url), path.join(home, '.bin/docker'));
  fs.writeFileSync(rc, `PS1='\\[\\e[32m\\]${label}\\[\\e[0m\\]:\\[\\e[34m\\]\\w\\[\\e[0m\\]\\$ '\n`);
  const env = { HOME: home, USER: 'deploy', LOGNAME: 'deploy', PATH: path.join(home, '.bin') + ':/usr/bin:/bin', TERM: 'xterm-256color', LANG: 'en_US.UTF-8', GIT_PAGER: 'cat', GIT_CONFIG_NOSYSTEM: '1', BASH_SILENCE_DEPRECATION_WARNING: '1' };
  const server = new ssh2.Server({ hostKeys: [privateKey] }, (client) => {
    client.on('error', () => {});
    client.on('authentication', (ctx) => (ctx.method === 'password' ? ctx.accept() : ctx.reject(['password'])));
    // Its own ports are this computer's, with the made-up app on 3000; as a jump host, every other address leads back here.
    client.on('tcpip', (accept, reject, info) => { const s = net.connect(info.destIP === 'localhost' ? { host: 'localhost', port: info.destPort === 3000 ? appPort : info.destPort } : { host: '127.0.0.1', port }, () => { const c = accept(); c.on('error', () => {}); s.pipe(c).pipe(s); }).on('error', () => reject?.()); });
    client.on('session', (accept) => {
      const session = accept(); let pty = { rows: 24, cols: 80 }, tty = false;
      const run = (stream, cmd, args) => {
        const child = spawn(cmd, args, { cwd: home, env });
        stream.pipe(child.stdin); child.stdin.on('error', () => {});
        child.stdout.on('data', (d) => stream.write(d)); child.stderr.on('data', (d) => stream.stderr.write(d));
        child.on('close', (code) => { try { stream.exit(code ?? 1); stream.end(); } catch { /* gone */ } });
        stream.on('close', () => child.kill());
      };
      session.on('pty', (ok, no, info) => { pty = info; tty = true; ok?.(); });
      session.on('window-change', (ok) => ok?.());
      session.on('shell', (ok) => run(ok(), 'python3', ['-c', 'import pty,sys; pty.spawn(sys.argv[1:])', 'sh', '-c', `stty rows ${pty.rows} cols ${pty.cols}; exec bash --noprofile --rcfile "${rc}" -i`]));
      const say = (stream, text) => { stream.write(text); stream.exit(0); stream.end(); };
      session.on('exec', (ok, no, info) => (info.command.includes('webdesk-ports') ? say(ok(), fakePorts) : process.env.DEMO_MONITOR && info.command.includes('webdesk-monitor') ? fakeMonitor(ok()) : tty ? run(ok(), 'python3', ['-c', 'import pty,sys; pty.spawn(sys.argv[1:])', 'sh', '-c', `stty rows ${pty.rows} cols ${pty.cols}; ${info.command}`]) : run(ok(), 'sh', ['-c', info.command])));
      session.on('sftp', (ok) => serveSftp(ok(), home));
    });
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { hostKey, close: () => server.close() };
}

function serveSftp(sftp, home) {
  const handles = new Map(); let next = 1;
  const open = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(next); handles.set(next++, v); return b; };
  const get = (b) => handles.get(b.readUInt32BE(0));
  const attrs = (s) => ({ mode: s.mode, uid: 1000, gid: 1000, size: s.size, atime: s.atimeMs / 1000 | 0, mtime: s.mtimeMs / 1000 | 0 });
  const safe = (id, fn) => { try { fn(); } catch (e) { sftp.status(id, e.code === 'ENOENT' ? S.NO_SUCH_FILE : S.FAILURE); } };
  sftp.on('REALPATH', (id, p) => { const f = path.resolve(home, p); sftp.name(id, [{ filename: f, longname: f, attrs: {} }]); });
  for (const op of ['STAT', 'LSTAT']) sftp.on(op, (id, p) => safe(id, () => sftp.attrs(id, attrs(fs[op.toLowerCase() + 'Sync'](p)))));
  sftp.on('OPENDIR', (id, p) => safe(id, () => sftp.handle(id, open({ dir: p, names: fs.readdirSync(p).filter((n) => !['.demorc', '.bin'].includes(n)) }))));
  sftp.on('READDIR', (id, h) => safe(id, () => {
    const d = get(h); if (d.done) return sftp.status(id, S.EOF); d.done = true;
    sftp.name(id, d.names.map((n) => ({ filename: n, longname: n, attrs: attrs(fs.lstatSync(path.join(d.dir, n))) })));
  }));
  sftp.on('OPEN', (id, p, flags) => safe(id, () => sftp.handle(id, open({ fd: fs.openSync(p, ssh2.utils.sftp.flagsToString(flags) || 'r') }))));
  sftp.on('FSTAT', (id, h) => safe(id, () => sftp.attrs(id, attrs(fs.fstatSync(get(h).fd)))));
  sftp.on('READ', (id, h, off, len) => safe(id, () => { const b = Buffer.alloc(len), n = fs.readSync(get(h).fd, b, 0, len, off); if (n) sftp.data(id, b.subarray(0, n)); else sftp.status(id, S.EOF); }));
  const done = (id, fn) => safe(id, () => { fn(); sftp.status(id, S.OK); });
  sftp.on('WRITE', (id, h, off, buf) => done(id, () => fs.writeSync(get(h).fd, buf, 0, buf.length, off)));
  sftp.on('SETSTAT', (id, p, a) => done(id, () => a.mode != null && fs.chmodSync(p, a.mode & 0o777)));
  sftp.on('FSETSTAT', (id, h, a) => done(id, () => a.mode != null && fs.fchmodSync(get(h).fd, a.mode & 0o777)));
  sftp.on('RENAME', (id, a, b) => done(id, () => fs.renameSync(a, b)));
  sftp.on('REMOVE', (id, p) => done(id, () => fs.unlinkSync(p)));
  sftp.on('MKDIR', (id, p) => done(id, () => fs.mkdirSync(p)));
  sftp.on('RMDIR', (id, p) => done(id, () => fs.rmdirSync(p)));
  sftp.on('CLOSE', (id, h) => { const v = get(h); if (v?.fd) fs.closeSync(v.fd); handles.delete(h.readUInt32BE(0)); sftp.status(id, S.OK); });
}
