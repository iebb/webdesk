// The editor's file operations, over SFTP.
import crypto from 'node:crypto';
import path from 'node:path';
import { checkPath, decodeUtf8, isBinary, MAX_READ, sq } from './git-format.js';

const p = path.posix;
export const statOf = (call) => async (x) => { const a = await call('stat', x); return { dir: a.isDirectory(), size: a.size, mtime: a.mtime * 1000, mode: a.mode & 0o7777 }; };

export function fileOps({ ctx, sftp, call, exec }) {
  const stat = statOf(call);
  const readAll = (x) => call('readFile', x);
  const rename = (a, b) => (typeof sftp.ext_openssh_rename === 'function' ? call('ext_openssh_rename', a, b).catch(() => call('rename', a, b)) : call('rename', a, b));

  return {
    async list({ path: dir }) {
      dir = checkPath(dir);
      const entries = await call('readdir', dir);
      // Follow symlinks so linked folders can be expanded.
      const out = await Promise.all(entries.filter((x) => x.filename !== '.' && x.filename !== '..').map(async (x) => {
        let isDir = x.attrs.isDirectory(); const link = x.attrs.isSymbolicLink();
        if (link) { try { isDir = (await call('stat', p.join(dir, x.filename))).isDirectory(); } catch {} }
        return { name: x.filename, dir: isDir, link, size: x.attrs.size, mtime: x.attrs.mtime * 1000 };
      }));
      return { path: dir, entries: out };
    },
    async stat({ path: x }) { x = checkPath(x); const s = await stat(x); return { path: x, dir: s.dir, size: s.size, mtime: s.mtime }; },
    async read({ path: x }) {
      x = checkPath(x);
      const s = await stat(x);
      if (s.dir) throw new Error('That is a folder.');
      if (s.size > MAX_READ) throw new Error('File is larger than 2 MB.');
      const buf = await readAll(x);
      if (buf.length > MAX_READ) throw new Error('File is larger than 2 MB.');
      if (isBinary(buf)) throw new Error('Binary file: not opened.');
      const content = decodeUtf8(buf);
      if (content == null) throw new Error('Not a UTF-8 text file.');
      return { path: x, content, mtime: s.mtime, size: s.size };
    },
    async write({ path: x, content, expectMtime }) {
      x = checkPath(x);
      if (typeof content !== 'string') throw new Error('No content');
      const data = Buffer.from(content, 'utf8');
      if (data.length > MAX_READ) throw new Error('File is larger than 2 MB.');
      let target = x, mode = 0o644;
      try {
        target = await call('realpath', x); // write through symlinks instead of replacing them
        const s = await stat(target);
        if (s.dir) throw new Error('That is a folder.');
        if (expectMtime != null && s.mtime !== Number(expectMtime)) {
          const e = new Error('The file changed on the host since you opened it.'); e.conflict = true; e.mtime = s.mtime; throw e;
        }
        mode = s.mode;
      } catch (e) {
        if (e.conflict || e.message === 'That is a folder.') throw e;
        if (e.code !== 2) throw e; // new file
        if (expectMtime != null) { const c = new Error('The file was deleted on the host since you opened it.'); c.conflict = true; c.mtime = null; throw c; }
      }
      const tmp = p.join(p.dirname(target), `.${p.basename(target)}.webdesk-${crypto.randomBytes(8).toString('hex')}.tmp`);
      try {
        await call('writeFile', tmp, data, { mode, flag: 'wx' }); // exclusive: never follow a planted file or symlink
        await call('chmod', tmp, mode); // writeFile's mode is masked by the umask
        await rename(tmp, target);
      } catch (e) { sftp.unlink(tmp, () => {}); throw e; }
      const s = await stat(target);
      ctx.log(`editor write ${data.length} bytes`);
      return { path: x, mtime: s.mtime, size: s.size };
    },
    async create({ path: x }) {
      x = checkPath(x);
      const h = await call('open', x, 'wx');
      await call('close', h);
      return { path: x, mtime: (await stat(x)).mtime };
    },
    async mkdir({ path: x }) { await call('mkdir', checkPath(x)); return {}; },
    async rename({ from, to }) { await call('rename', checkPath(from, 'Source'), checkPath(to, 'Target')); return {}; },
    async remove({ path: x, recursive }) {
      x = checkPath(x);
      if (x === '/' || x.split('/').length < 3) throw new Error('Refusing to delete a top-level folder.');
      const a = await call('lstat', x);
      if (!a.isDirectory()) { await call('unlink', x); return {}; }
      if (!recursive) { await call('rmdir', x); return {}; }
      const r = await exec(`rm -rf -- ${sq(x)}`);
      if (r.code !== 0) throw new Error(r.stderr.trim() || 'Delete failed');
      return {};
    },
  };
}
