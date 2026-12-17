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
import { makeExec } from './exec.js';
import { fileOps } from './files.js';
import { gitOps } from './git.js';

export function serveEditor(ctx, ws, conn) {
  const send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  conn.sftp((err, sftp) => {
    if (err) { send({ t: 'error', message: 'SFTP is not available on this server.' }); return ws.close(); }
    const call = (fn, ...a) => new Promise((res, rej) => sftp[fn](...a, (e, v) => (e ? rej(e) : res(v))));
    const errMsg = (e) => ({ 2: 'Not found', 3: 'Permission denied', 4: 'Failed', 11: 'Already exists' }[e.code] || e.message || 'Failed');

    const exec = makeExec(conn);
    const ops = { ...fileOps({ ctx, sftp, call, exec }), ...gitOps({ ctx, call, exec, send }) };
    sftp.realpath('.', (e, home) => send({ t: 'ready', home: e ? '/' : home }));

    ws.on('message', async (data, bin) => {
      if (bin) return;
      let m; try { m = JSON.parse(data); } catch { return; }
      if (typeof m.id !== 'number' || !Object.hasOwn(ops, m.op)) return;
      try { send({ id: m.id, ok: true, ...(await ops[m.op](m)) }); }
      catch (e) { send({ id: m.id, error: errMsg(e), ...(e.conflict ? { conflict: true, mtime: e.mtime } : {}) }); }
    });
  });
}
