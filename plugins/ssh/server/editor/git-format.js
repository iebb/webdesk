// Pure helpers for the editor: checking paths and refs, building git commands, reading git's output.
import path from 'node:path';

export const MAX_READ = 2 * 1024 * 1024;
export const MAX_DIFF = 1024 * 1024;

// Single-quote for a POSIX shell.
export const sq = (x) => `'${String(x).replace(/'/g, `'\\''`)}'`;

export function checkPath(x, what = 'Path') {
  if (typeof x !== 'string' || !x.startsWith('/')) throw new Error(`${what} must be absolute`);
  if (x.length > 4096 || /[\0\r\n]/.test(x)) throw new Error(`${what} is not valid`);
  const n = path.posix.normalize(x);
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
      const n = path.posix.normalize(x);
      if (n === repo) return '.';
      if (!n.startsWith(repo === '/' ? '/' : repo + '/')) throw new Error('File is outside the repository');
      rel = n.slice(repo === '/' ? 1 : repo.length + 1);
    }
    rel = path.posix.normalize(rel);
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
