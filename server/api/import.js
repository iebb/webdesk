// Import sessions from other clients (Termius, SSH config, PuTTY, MobaXterm, .rdp, Remmina, CSV).
// Nothing is created before the user confirms the preview, and secrets are never imported.
import crypto from 'node:crypto';
import { route } from '../http/router.js';
import { httpError } from '../http/io.js';
import * as hooks from '../core/hooks.js';
import * as plugins from '../plugins/host.js';
import { parseSessions } from '../services/importers.js';
import { splitFields } from '../core/connections.js';
import { Upstreams, Users } from '../core/store.js';
import { emptyOrganizer } from './personal.js';

const sig = (kind, v) => `${kind}|${String(v.host).toLowerCase()}|${v.port || ''}|${v.username || ''}`;
const existingOf = (user) => new Map(Upstreams.listFor(user).filter((u) => u.owner === user).map((u) => [sig(u.kind, u.config), u.id]));
const needMethod = (enrolling) => { if (enrolling) throw httpError(403, 'Add a sign-in method first.', { enroll: true }); };

export default [
  route('POST', '/import/preview', async ({ user, enrolling, body }) => {
    needMethod(enrolling);
    const existing = existingOf(user);
    const b = await body(6 << 20);
    const files = (Array.isArray(b.files) ? b.files : []).slice(0, 50);
    const out = [];
    for (const f of files) {
      const { format, items } = parseSessions(f.text, String(f.name || '').slice(0, 200));
      for (const it of items) out.push({ ...it, source: String(f.name || 'pasted').slice(0, 200), format, available: !!plugins.protocol(it.kind), duplicate: existing.has(sig(it.kind, it.values)) });
    }
    return { items: out.slice(0, 1000) };
  }),
  route('POST', '/import/apply', async ({ user, rec, enrolling, body }) => {
    needMethod(enrolling);
    const existing = existingOf(user);
    const b = await body(2 << 20);
    const org = rec?.organizer || emptyOrganizer();
    const folderId = (names) => { // find or create each level of "A/B/C"
      let parent = null;
      for (const name of names) {
        let f = org.folders.find((x) => x.name === name && (x.parent || null) === parent);
        if (!f) { if (org.folders.length >= 500) break; f = { id: crypto.randomBytes(5).toString('hex'), name, parent, collapsed: false }; org.folders.push(f); }
        parent = f.id;
      }
      return parent;
    };
    let created = 0; const skipped = [];
    const sshByName = new Map(), jumps = []; // jump hosts are linked once every connection exists
    for (const it of (Array.isArray(b.items) ? b.items : []).slice(0, 500)) {
      const a = plugins.protocol(it?.kind);
      if (!a) { skipped.push(`${it?.name}: protocol not available`); continue; }
      const v = it.values || {};
      const values = { host: v.host, port: v.port, username: v.username, ...(v.domain ? { domain: v.domain } : {}) }; // never secrets
      const { config } = splitFields(a, values, true);
      for (const f of a.fields) if (!(f.key in config) && f.default !== undefined && !f.secret) config[f.key] = f.default;
      if (!config.host || !/^[A-Za-z0-9._:\-[\]%]{1,253}$/.test(config.host)) { skipped.push(`${it.name}: bad host`); continue; }
      const known = existing.get(sig(a.kind, config));
      if (known) { if (a.kind === 'ssh') sshByName.set(String(it.name), known); skipped.push(`${it.name}: already exists`); continue; }
      const u = Upstreams.create(user, a.kind, String(it.name || config.host).slice(0, 80), config, {});
      existing.set(sig(a.kind, config), u.id); created++;
      if (a.kind === 'ssh') { sshByName.set(String(it.name), u.id); if (it.jump) jumps.push([u, String(it.jump)]); }
      const fid = Array.isArray(it.folder) && it.folder.length ? folderId(it.folder.map((x) => String(x).slice(0, 80)).slice(0, 8)) : null;
      if (fid) org.place[`${u.id}:${a.kind === 'ssh' ? 'shell' : 'host'}`] = fid;
      if (it.memo) org.memos[u.id] = String(it.memo).slice(0, 4000);
      hooks.emit('upstream.create', { user, upstream: { id: u.id, kind: u.kind, name: u.name } });
    }
    for (const [u, name] of jumps) { const id = sshByName.get(name); if (id && id !== u.id) Upstreams.update(u, { config: { jump: id } }); }
    Users.update(user, (r) => { r.organizer = org; });
    console.log(`[import] ${user} imported ${created} connection(s)`);
    return { created, skipped };
  }),
];
