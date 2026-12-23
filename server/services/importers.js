// Session importers: turn exports from other clients into webdesk connections.
//   Termius (CSV export, or its ~/.ssh/config export), OpenSSH config, generic CSV, PuTTY (.reg),
//   MobaXterm (.mxtsessions), Microsoft Remote Desktop (.rdp), Remmina (.remmina).
// Output items: { kind: 'ssh'|'rdp'|'vnc', name, folder: ['Group', 'Sub'], values: {host, port, username, ...}, memo?, jump?: name of another item, warnings: [] }
// Passwords and key files are never imported (most formats don't carry them, and those that do keep
// them machine-encrypted); SSH asks for a password on connect, and keys are added in webdesk.
const KINDS = { ssh: 'ssh', telnet: null, rdp: 'rdp', vnc: 'vnc' };
const clean = (s, n = 200) => String(s ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);
const splitPath = (s) => clean(s, 400).split(/[\\/>]+/).map((x) => clean(x, 80)).filter(Boolean).slice(0, 8);
const port = (p) => { const n = Number(p); return Number.isInteger(n) && n > 0 && n < 65536 ? n : undefined; };
const hostOk = (h) => /^[A-Za-z0-9._:\-[\]%]{1,253}$/.test(h);

function item(kind, name, host, p, username, folder = [], extra = {}) {
  host = clean(host, 253); kind = KINDS[String(kind || 'ssh').toLowerCase()] ?? null;
  if (!kind || !host || !hostOk(host)) return null;
  const warnings = [];
  const values = { host, ...(port(p) ? { port: port(p) } : {}), ...(clean(username) ? { username: clean(username, 100) } : {}) };
  if (extra.domain) values.domain = clean(extra.domain, 100);
  if (kind === 'ssh' && !values.username) warnings.push('noUser');
  if (extra.identity) warnings.push('keyFile');
  if (extra.password) warnings.push('password');
  return { kind, name: clean(name, 80) || `${values.username ? values.username + '@' : ''}${host}`, folder, values, ...(extra.memo ? { memo: clean(extra.memo, 2000) } : {}), ...(extra.jump ? { jump: clean(extra.jump, 100) } : {}), warnings };
}

// ---------- OpenSSH config (also what Termius and many tools can export) ----------
export function parseSshConfig(text) {
  const out = []; let cur = null; const groups = [];
  for (const raw of text.split(/\r?\n/)) {
    const g = /^\s*#\s*(?:group|folder)\s*[:=]\s*(.+)$/i.exec(raw); // "# group: Prod/Web" (Termius-style comments)
    if (g) { groups.splice(0, groups.length, ...splitPath(g[1])); continue; }
    if (raw.length > 4096) continue; // no real config line is this long; keeps the regexes linear-ish
    const hash = raw.search(/\s#/); const line = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(\S+)\s*(?:=\s*|\s+)(.+)$/.exec(line); if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].replace(/^"|"$/g, '');
    if (key === 'host' || key === 'match') {
      cur = null;
      if (key === 'match') continue;
      for (const alias of val.split(/\s+/)) {
        if (/[*?!]/.test(alias)) continue; // patterns are defaults, not sessions
        cur = cur || []; cur.push({ alias, opts: {}, folder: [...groups] });
      }
      if (cur) out.push(...cur);
      continue;
    }
    if (cur) for (const c of cur) if (!(key in c.opts)) c.opts[key] = val;
  }
  const proxy = (o) => { const p = o.proxyjump || o.proxycommand; return p && p.toLowerCase() !== 'none' ? p : ''; };
  const items = out.map((c) => item('ssh', c.alias, c.opts.hostname || c.alias, c.opts.port, c.opts.user, c.folder, { identity: c.opts.identityfile, jump: proxy(c.opts) })).filter(Boolean);
  // A jump host that is itself in this file is kept, by name. Anything else (a chain, an address, a command) can't be followed.
  for (const it of items) if (it.jump && !items.some((x) => x !== it && x.name === it.jump)) { delete it.jump; it.warnings.push('jumpHost'); }
  return items;
}

// ---------- CSV (Termius export and generic) ----------
export function parseCsvRows(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; continue; }
    if (c === '"') q = true; else if (c === ',' || c === ';' || c === '\t') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
export function parseCsv(text) {
  const rows = parseCsvRows(text.replace(/^\uFEFF/, ''));
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z/]/g, ''));
  const col = (...names) => head.findIndex((h) => names.includes(h));
  const ix = { name: col('label', 'name', 'alias', 'title', 'session'), host: col('hostname/ip', 'hostname', 'host', 'address', 'ip', 'server'), port: col('port'),
    user: col('username', 'user', 'login'), proto: col('protocol', 'type', 'kind'), group: col('groups', 'group', 'folder', 'path'), notes: col('notes', 'note', 'description', 'memo'),
    password: col('password'), key: col('sshkey', 'key', 'identity', 'identityfile') };
  if (ix.host < 0) return [];
  return rows.slice(1).map((r) => {
    const get = (k) => (ix[k] >= 0 ? r[ix[k]] ?? '' : '');
    return item(get('proto') || 'ssh', get('name'), get('host'), get('port'), get('user'), splitPath(get('group')), { memo: get('notes'), password: get('password'), identity: get('key') });
  }).filter(Boolean);
}

// ---------- PuTTY registry export ----------
export function parsePuttyReg(text) {
  const out = []; let cur = null;
  const flush = () => { if (cur) out.push(item(cur.Protocol || 'ssh', cur.name, cur.HostName, cur.PortNumber, cur.UserName)); };
  for (const line of text.replace(/\u0000/g, '').split(/\r?\n/)) {
    const s = /^\[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\(.+)\]$/i.exec(line.trim());
    if (s) { flush(); cur = { name: decodeURIComponent(s[1].replace(/%(?![0-9A-F]{2})/gi, '%25')) }; continue; }
    if (/^\[/.test(line)) { flush(); cur = null; continue; }
    const kv = /^"([^"]+)"=(?:"((?:[^"\\]|\\.)*)"|dword:([0-9a-f]{8}))/i.exec(line.trim());
    if (cur && kv) cur[kv[1]] = kv[3] ? String(parseInt(kv[3], 16)) : kv[2].replace(/\\(.)/g, '$1');
  }
  flush();
  return out.filter(Boolean).filter((x) => x.name !== 'Default Settings');
}

// ---------- MobaXterm sessions ----------
const MOBA = { 109: 'ssh', 91: 'rdp', 128: 'vnc' };
export function parseMoba(text) {
  const out = []; let folder = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^\[Bookmarks(_\d+)?\]$/i.test(line)) { folder = []; continue; }
    const sub = /^SubRep=(.*)$/i.exec(line); if (sub) { folder = splitPath(sub[1]); continue; }
    const m = /^([^=]+)=#(\d+)#(.*)$/.exec(line); if (!m) continue;
    const kind = MOBA[m[2]]; if (!kind) continue;
    const f = m[3].split('%'); // "<flag>%host%port%user%..."
    out.push(item(kind, m[1], f[1], f[2], f[3], folder));
  }
  return out.filter(Boolean);
}

// ---------- .rdp ----------
export function parseRdp(text, filename = '') {
  const o = {};
  for (const line of text.replace(/\u0000/g, '').split(/\r?\n/)) { const m = /^([^:]+):[sib]:(.*)$/.exec(line.trim()); if (m) o[m[1].toLowerCase()] = m[2]; }
  const addr = o['full address'] || ''; if (!addr) return [];
  const [, host, p] = /^\[?([^\]]+?)\]?(?::(\d+))?$/.exec(addr) || [];
  let user = o.username || '', domain = o.domain || '';
  if (user.includes('\\')) [domain, user] = user.split('\\');
  return [item('rdp', filename.replace(/\.rdp$/i, ''), host, p, user, [], { domain, password: o['password 51'] })].filter(Boolean);
}

// ---------- Remmina ----------
export function parseRemmina(text) {
  const o = {};
  for (const line of text.split(/\r?\n/)) { const m = /^([^=]+)=(.*)$/.exec(line.trim()); if (m) o[m[1].trim().toLowerCase()] = m[2]; }
  const proto = { SSH: 'ssh', RDP: 'rdp', VNC: 'vnc' }[String(o.protocol || '').toUpperCase()];
  const [host, p] = String(o.server || o.ssh_server || '').split(':');
  return [item(proto, o.name, host, p, o.username || o.ssh_username, splitPath(o.group || ''), { domain: o.domain, password: o.password })].filter(Boolean);
}

/** Detect the format and parse. */
export function parseSessions(text, filename = '') {
  text = String(text || '').slice(0, 2 << 20).split('\n').map((l) => (l.length > 8192 ? '' : l)).join('\n'); // overlong lines are never valid entries
  const fn = filename.toLowerCase();
  let format, items;
  if (fn.endsWith('.rdp') || /^full address:s:/m.test(text)) { format = 'rdp'; items = parseRdp(text, filename); }
  else if (fn.endsWith('.remmina') || /^\[remmina\]/m.test(text)) { format = 'remmina'; items = parseRemmina(text); }
  else if (/SimonTatham\\PuTTY\\Sessions/i.test(text)) { format = 'putty'; items = parsePuttyReg(text); }
  else if (fn.endsWith('.mxtsessions') || /^\[Bookmarks(_\d+)?\]/m.test(text)) { format = 'mobaxterm'; items = parseMoba(text); }
  else if (fn.endsWith('.csv') || /(hostname|host|address)[^\n]*[,;\t]/i.test(text.split('\n')[0].slice(0, 4096))) { format = 'csv'; items = parseCsv(text); }
  else { format = 'ssh_config'; items = parseSshConfig(text); }
  return { format, items: items.slice(0, 1000) };
}
