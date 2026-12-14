// Code editor + git over the session WebSocket (/ws/session/<upstream>/<device>?mode=editor).
// Files go over SFTP; git runs through conn.exec with every argument single-quoted.
//
// gateway -> browser: {t:'ready', home} first. Every reply is {id, ok:true, ...} or {id, error, conflict?}.
// Long git ops (pull/push/fetch/clone) also send {id, progress:text} zero or more times before the reply.
// All paths are absolute POSIX paths unless noted. Requests: {id:number, op, ...}
//
// Files
//   list    {path}                         -> {path, entries:[{name, dir, link, size, mtime}]}       (mtime in ms)
//   stat    {path}                         -> {path, dir, size, mtime}
//   read    {path}                         -> {path, content, mtime, size}   utf-8 only, ≤2 MB, no NUL in first 8 KB
//   write   {path, content, expectMtime?}  -> {path, mtime, size}            mtime mismatch -> {id, error, conflict:true, mtime}
//                                            (temp file in the same folder, then rename; mode is preserved)
//   create  {path}                         -> {path, mtime}                  empty file, fails if it exists
//   mkdir   {path}                         -> {}
//   rename  {from, to}                     -> {}
//   remove  {path, recursive?}             -> {}                             folders need recursive:true unless empty
// Git ({repo} is the absolute top-level; {paths} are repo-relative, or absolute inside the repo)
//   git.root     {path}                    -> {root: string|null}
//   git.status   {repo}                    -> {branch, oid, detached, upstream, ahead, behind, files:[{path, orig?, x, y, kind}]}
//                                            kind: changed|renamed|unmerged|untracked; x/y are the index/worktree letters ('.' = none)
//   git.diff     {repo, path?, staged?, untracked?} -> {diff, truncated}     capped at 1 MB
//   git.stage    {repo, paths[]}  git.unstage {repo, paths[]}  git.discard {repo, paths[], untracked?:paths[]}  -> {}
//                (discard restores tracked worktree changes; untracked paths are deleted with git clean)
//   git.commit   {repo, message}           -> {hash}                         message goes through stdin (-F -)
//   git.log      {repo, n≤100}             -> {commits:[{hash, author, email, date, subject}]}
//   git.branches {repo}                    -> {current, local:[{name, upstream, hash}], remote:[{name, hash}]}
//   git.checkout {repo, branch, create?, remote?} -> {}                       remote:true tracks e.g. origin/feat as feat
//   git.pull {repo} (--ff-only)  git.push {repo}  git.fetch {repo}           -> {output}
//   git.clone    {url, dir}                -> {dir}                          url: https://, ssh:// or git@host:path
// Git never prompts (GIT_TERMINAL_PROMPT=0, no stdin); pull/push use the host's own SSH keys / credential helper.
// Nothing here logs file contents or commit messages.
import crypto from 'node:crypto';
import path from 'node:path';

const p = path.posix;
export const MAX_READ = 2 * 1024 * 1024;
export const MAX_DIFF = 1024 * 1024;
const T_SHORT = 60_000, T_LONG = 300_000;

// ---------------- pure helpers (unit-tested) ----------------

// Single-quote for a POSIX shell.
export const sq = (x) => `'${String(x).replace(/'/g, `'\\''`)}'`;

export function checkPath(x, what = 'Path') {
  if (typeof x !== 'string' || !x.startsWith('/')) throw new Error(`${what} must be absolute`);
  if (x.length > 4096 || /[\0\r\n]/.test(x)) throw new Error(`${what} is not valid`);
  const n = p.normalize(x);
  return n.length > 1 ? n.replace(/\/+$/, '') : n;
}

export function checkRef(x, what = 'Branch name') {
  if (typeof x !== 'string' || !/^[A-Za-z0-9._/-]+$/.test(x) || x.length > 250
    || x.startsWith('-') || x.startsWith('/') || x.endsWith('/') || x.endsWith('.') || x.endsWith('.lock')
    || x.includes('..') || x.includes('//') || x.includes('/.') || x.startsWith('.')) throw new Error(`${what} is not valid`);
  return x;
}

// Repo-relative pathspecs. Absolute paths must lie inside the repo. '.' means everything.
export function checkRepoPaths(repo, paths) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 5000) throw new Error('No files given');
  return paths.map((x) => {
    if (typeof x !== 'string' || !x || x.length > 4096 || /[\0\r\n]/.test(x)) throw new Error('File path is not valid');
    let rel = x;
    if (x.startsWith('/')) {
      const n = p.normalize(x);
      if (n === repo) return '.';
      if (!n.startsWith(repo === '/' ? '/' : repo + '/')) throw new Error('File is outside the repository');
      rel = n.slice(repo === '/' ? 1 : repo.length + 1);
    }
    rel = p.normalize(rel);
    if (rel === '..' || rel.startsWith('../')) throw new Error('File is outside the repository');
    return rel;
  });
}

export function checkCloneUrl(u) {
  if (typeof u !== 'string' || u.length > 2048 || /[\s\0'"`\\]/.test(u) || u.startsWith('-')) throw new Error('Repository URL is not valid');
  if (/^https:\/\/[A-Za-z0-9.-]+(:\d+)?\/\S+$/.test(u)) return u;
  if (/^ssh:\/\/([A-Za-z0-9._-]+@)?[A-Za-z0-9.-]+(:\d+)?\/\S+$/.test(u)) return u;
  if (/^git@[A-Za-z0-9.-]+:[A-Za-z0-9._~/-]+$/.test(u)) return u;
  throw new Error('Use an https://, ssh:// or git@host:path URL');
}

// Default folder name for a clone URL.
export function repoName(u) {
  const m = /([^/:]+?)(\.git)?\/?$/.exec(String(u));
  return m ? m[1] : 'repo';
}

// `git status --porcelain=v2 -b -z`
export function parseStatus(text) {
  const out = { branch: null, oid: null, detached: false, upstream: null, ahead: 0, behind: 0, files: [] };
  const recs = text.split('\0');
  const field = (s, n) => { // first n space-separated fields, then the rest (the path may contain spaces)
    const parts = []; let i = 0;
    for (let k = 0; k < n; k++) { const j = s.indexOf(' ', i); if (j < 0) return null; parts.push(s.slice(i, j)); i = j + 1; }
    parts.push(s.slice(i)); return parts;
  };
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (!r) continue;
    if (r.startsWith('# ')) {
      const [, key, ...rest] = r.split(' '); const v = rest.join(' ');
      if (key === 'branch.oid') out.oid = v === '(initial)' ? null : v;
      else if (key === 'branch.head') { if (v === '(detached)') out.detached = true; else out.branch = v; }
      else if (key === 'branch.upstream') out.upstream = v;
      else if (key === 'branch.ab') { const m = /^\+(\d+) -(\d+)$/.exec(v); if (m) { out.ahead = +m[1]; out.behind = +m[2]; } }
      continue;
    }
    const t = r[0];
    if (t === '1') { const f = field(r, 8); if (f) out.files.push({ path: f[8], x: f[1][0], y: f[1][1], kind: 'changed' }); }
    else if (t === '2') { const f = field(r, 9); if (f) out.files.push({ path: f[9], orig: recs[++i], x: f[1][0], y: f[1][1], kind: 'renamed' }); }
    else if (t === 'u') { const f = field(r, 10); if (f) out.files.push({ path: f[10], x: f[1][0], y: f[1][1], kind: 'unmerged' }); }
    else if (t === '?') out.files.push({ path: r.slice(2), x: '.', y: '?', kind: 'untracked' });
  }
  return out;
}

export const LOG_FORMAT = '%H%x1f%an%x1f%ae%x1f%aI%x1f%s%x1e';
export function parseLog(text) {
  return text.split('\x1e').map((s) => s.replace(/^\n/, '')).filter(Boolean).map((s) => {
    const [hash, author, email, date, subject = ''] = s.split('\x1f');
    return { hash, author, email, date, subject };
  });
}

export const BRANCH_FORMAT = '%(refname)%1f%(objectname:short)%1f%(upstream:short)%1f%(HEAD)';
export function parseBranches(text) {
  const out = { current: null, local: [], remote: [] };
  for (const line of text.split('\n')) {
    if (!line) continue;
    const [ref, hash, upstream, head] = line.split('\x1f');
    if (ref.startsWith('refs/heads/')) {
      const name = ref.slice(11);
      out.local.push({ name, hash, upstream: upstream || null });
      if (head === '*') out.current = name;
    } else if (ref.startsWith('refs/remotes/')) {
      const name = ref.slice(13);
      if (!name.endsWith('/HEAD')) out.remote.push({ name, hash });
    }
  }
  return out;
}

export function isBinary(buf) { return buf.subarray(0, 8192).includes(0); }
export function decodeUtf8(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return null; }
}

// Make git failures readable, and say why credentials can't be asked for.
export function gitError(stderr, code) {
  const s = String(stderr || '').replace(/\r/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean)
    .filter((l) => !/^(remote: )?(Counting|Compressing|Receiving|Resolving|Enumerating|Writing|Total|Delta)/.test(l));
  let msg = s.slice(-6).join('\n') || `git exited with code ${code}`;
  if (/terminal prompts disabled|could not read (Username|Password)|Authentication failed|Permission denied \(publickey|Host key verification failed|could not read from remote repository/i.test(msg)) {
    msg += '\n\nGit can’t ask for credentials here (GIT_TERMINAL_PROMPT=0). Set up an SSH key, a known_hosts entry or a credential helper for this user on the host, or run the command once in the terminal.';
  }
  if (/command not found|git: not found/.test(msg)) msg = 'git is not installed on this host.';
  return msg;
}

// The shell command for one git invocation: cd into the repo, never prompt, quote every argument.
export function gitCommand(cwd, args) {
  return `cd ${sq(cwd)} && LC_ALL=C GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never GIT_OPTIONAL_LOCKS=0 GIT_PAGER=cat `
    + `git --literal-pathspecs -c color.ui=false -c core.quotepath=false ${args.map(sq).join(' ')}`;
}

// ---------------- session ----------------

export function serveEditor(ctx, ws, conn) {
  const send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  conn.sftp((err, sftp) => {
    if (err) { send({ t: 'error', message: 'SFTP is not available on this server.' }); return ws.close(); }
    const call = (fn, ...a) => new Promise((res, rej) => sftp[fn](...a, (e, v) => (e ? rej(e) : res(v))));
    const errMsg = (e) => ({ 2: 'Not found', 3: 'Permission denied', 4: 'Failed', 11: 'Already exists' }[e.code] || e.message || 'Failed');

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
    const git = async (cwd, args, opts = {}) => {
      const r = await exec(gitCommand(cwd, args), opts);
      if (r.code !== 0 && !(opts.okCodes || []).includes(r.code)) throw new Error(gitError(r.stderr, r.code));
      return r;
    };
    const progress = (id) => (t) => send({ id, progress: t });

    const stat = async (x) => { const a = await call('stat', x); return { dir: a.isDirectory(), size: a.size, mtime: a.mtime * 1000, mode: a.mode & 0o7777 }; };
    const readAll = (x) => call('readFile', x);
    const rename = (a, b) => (typeof sftp.ext_openssh_rename === 'function' ? call('ext_openssh_rename', a, b).catch(() => call('rename', a, b)) : call('rename', a, b));

    sftp.realpath('.', (e, home) => send({ t: 'ready', home: e ? '/' : home }));

    const ops = {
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

      async 'git.root'({ path: x }) {
        x = checkPath(x);
        let dir = x;
        try { if (!(await stat(x)).dir) dir = p.dirname(x); } catch { dir = p.dirname(x); }
        const r = await exec(gitCommand(dir, ['rev-parse', '--show-toplevel']));
        return { root: r.code === 0 ? r.stdout.toString().trim() || null : null };
      },
      async 'git.status'({ repo }) {
        repo = checkPath(repo, 'Repository');
        const r = await git(repo, ['status', '--porcelain=v2', '-b', '-z']);
        return { repo, ...parseStatus(r.stdout.toString()) };
      },
      async 'git.diff'({ repo, path: file, staged, untracked }) {
        repo = checkPath(repo, 'Repository');
        const files = file ? checkRepoPaths(repo, [file]) : [];
        const args = untracked && files.length ? ['diff', '--no-color', '--no-index', '--', '/dev/null', files[0]]
          : ['diff', '--no-color', '--no-ext-diff', ...(staged ? ['--cached'] : []), '--', ...files];
        const r = await git(repo, args, { max: MAX_DIFF, okCodes: [1] });
        return { diff: r.stdout.toString(), truncated: r.truncated };
      },
      async 'git.stage'({ repo, paths }) {
        repo = checkPath(repo, 'Repository');
        await git(repo, ['add', '-A', '--', ...checkRepoPaths(repo, paths)]);
        return {};
      },
      async 'git.unstage'({ repo, paths }) {
        repo = checkPath(repo, 'Repository');
        const files = checkRepoPaths(repo, paths);
        const head = await exec(gitCommand(repo, ['rev-parse', '--verify', '-q', 'HEAD']));
        if (head.code === 0) await git(repo, ['reset', '-q', 'HEAD', '--', ...files]);
        else await git(repo, ['rm', '--cached', '-r', '-q', '--', ...files]); // no commits yet
        return {};
      },
      async 'git.discard'({ repo, paths, untracked }) {
        repo = checkPath(repo, 'Repository');
        if (Array.isArray(paths) && paths.length) await git(repo, ['checkout', '-q', '--', ...checkRepoPaths(repo, paths)]);
        if (Array.isArray(untracked) && untracked.length) await git(repo, ['clean', '-f', '-d', '-q', '--', ...checkRepoPaths(repo, untracked)]);
        return {};
      },
      async 'git.commit'({ repo, message }) {
        repo = checkPath(repo, 'Repository');
        if (typeof message !== 'string' || !message.trim()) throw new Error('Write a commit message first.');
        if (message.length > 100_000) throw new Error('Commit message is too long.');
        await git(repo, ['commit', '-q', '-F', '-'], { stdin: message });
        const r = await git(repo, ['rev-parse', 'HEAD']);
        return { hash: r.stdout.toString().trim() };
      },
      async 'git.log'({ repo, n }) {
        repo = checkPath(repo, 'Repository');
        const count = Math.min(100, Math.max(1, Number(n) | 0 || 30));
        const r = await exec(gitCommand(repo, ['log', `-n${count}`, `--format=${LOG_FORMAT}`]));
        if (r.code !== 0) {
          if (/does not have any commits|bad default revision|unknown revision/i.test(r.stderr)) return { commits: [] };
          throw new Error(gitError(r.stderr, r.code));
        }
        return { commits: parseLog(r.stdout.toString()) };
      },
      async 'git.branches'({ repo }) {
        repo = checkPath(repo, 'Repository');
        const r = await git(repo, ['for-each-ref', `--format=${BRANCH_FORMAT}`, 'refs/heads', 'refs/remotes']);
        const b = parseBranches(r.stdout.toString());
        if (!b.current) { const h = await exec(gitCommand(repo, ['symbolic-ref', '--short', '-q', 'HEAD'])); if (h.code === 0) b.current = h.stdout.toString().trim() || null; }
        return b;
      },
      async 'git.checkout'({ repo, branch, create, remote }) {
        repo = checkPath(repo, 'Repository');
        checkRef(branch);
        await git(repo, create ? ['checkout', '-q', '-b', branch] : remote ? ['checkout', '-q', '--track', branch] : ['checkout', '-q', branch, '--']);
        return {};
      },
      async 'git.pull'({ id, repo }) {
        repo = checkPath(repo, 'Repository');
        const r = await git(repo, ['pull', '--ff-only', '--progress'], { timeout: T_LONG, onProgress: progress(id) });
        return { output: r.stdout.toString().slice(-4000) };
      },
      async 'git.push'({ id, repo }) {
        repo = checkPath(repo, 'Repository');
        const up = await exec(gitCommand(repo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']));
        let args = ['push', '--progress'];
        if (up.code !== 0) { // first push of a new branch: publish it to origin
          const head = await git(repo, ['symbolic-ref', '--short', 'HEAD']);
          args = ['push', '--progress', '-u', 'origin', checkRef(head.stdout.toString().trim())];
        }
        const r = await git(repo, args, { timeout: T_LONG, onProgress: progress(id) });
        return { output: r.stdout.toString().slice(-4000) };
      },
      async 'git.fetch'({ id, repo }) {
        repo = checkPath(repo, 'Repository');
        const r = await git(repo, ['fetch', '--all', '--prune', '--progress'], { timeout: T_LONG, onProgress: progress(id) });
        return { output: r.stdout.toString().slice(-4000) };
      },
      async 'git.clone'({ id, url, dir }) {
        url = checkCloneUrl(url); dir = checkPath(dir, 'Folder');
        if (dir === '/') throw new Error('Pick a folder to clone into.');
        await git(p.dirname(dir), ['clone', '--progress', '--', url, dir], { timeout: T_LONG, onProgress: progress(id) });
        ctx.log('editor git clone');
        return { dir };
      },
    };

    ws.on('message', async (data, bin) => {
      if (bin) return;
      let m; try { m = JSON.parse(data); } catch { return; }
      if (typeof m.id !== 'number' || !Object.hasOwn(ops, m.op)) return;
      try { send({ id: m.id, ok: true, ...(await ops[m.op](m)) }); }
      catch (e) { send({ id: m.id, error: errMsg(e), ...(e.conflict ? { conflict: true, mtime: e.mtime } : {}) }); }
    });
  });
}
