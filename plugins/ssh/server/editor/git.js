// The editor's git operations: each runs git on the host.
import path from 'node:path';
import { T_LONG } from './exec.js';
import { statOf } from './files.js';
import {
  BRANCH_FORMAT, checkCloneUrl, checkPath, checkRef, checkRepoPaths, gitCommand, gitError, LOG_FORMAT, MAX_DIFF, parseBranches, parseLog, parseStatus,
} from './git-format.js';

const p = path.posix;

export function gitOps({ ctx, call, exec, send }) {
  const stat = statOf(call);
  const git = async (cwd, args, opts = {}) => {
    const r = await exec(gitCommand(cwd, args), opts);
    if (r.code !== 0 && !(opts.okCodes || []).includes(r.code)) throw new Error(gitError(r.stderr, r.code));
    return r;
  };
  const progress = (id) => (t) => send({ id, progress: t });

  return {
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
}
