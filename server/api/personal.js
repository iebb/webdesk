// A user's own data: preferences, organizer (folders and memos), snippets, screen snapshots; and the user directory.
import crypto from 'node:crypto';
import { route } from '../http/router.js';
import { httpError } from '../http/io.js';
import { seal, Thumbs, unseal, Upstreams, Users } from '../core/store.js';
// The same checks the browser uses: themes hold only colors, numbers in range and fixed choices.
import { cleanLook, cleanThemes } from '../../public/app/core/theme-schema.js';

const LANGS = ['auto', 'en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'es'];
export const emptyOrganizer = () => ({ folders: [], place: {}, memos: {} });

/** Clean an organizer sent by the browser: bounded sizes, no dangling parents, no cycles. */
export function cleanOrganizer(b) {
  const folders = (Array.isArray(b.folders) ? b.folders : []).slice(0, 500).map((f) => ({ id: String(f.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24), name: String(f.name || 'Folder').slice(0, 80), parent: f.parent ? String(f.parent).slice(0, 24) : null, collapsed: !!f.collapsed })).filter((f) => f.id);
  const ids = new Set(folders.map((f) => f.id));
  for (const f of folders) { // drop dangling parents and cycles
    if (f.parent && !ids.has(f.parent)) f.parent = null;
    let p = f.parent, n = 0; while (p && n++ < 64) { if (p === f.id) { f.parent = null; break; } p = folders.find((x) => x.id === p)?.parent; }
  }
  const clean = (o, max, valid) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).slice(0, 5000).filter(([k, v]) => k.length <= 200 && valid(v)).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, max) : v]));
  return { folders, place: clean(b.place, 24, (v) => typeof v === 'string' && ids.has(v)), memos: clean(b.memos, 4000, (v) => typeof v === 'string' && v.trim()) };
}

// Saved terminal commands. Sealed at rest, since commands sometimes hold a token. Control characters are dropped:
// an escape sequence in a snippet could press Enter by itself when it is pasted.
const MAX_SNIPPETS = 200;
const snippetsOf = (user, rec) => (rec?.snippets ? unseal(rec.snippets, `snippets:${user}`).list || [] : []);
const saveSnippets = (user, list) => Users.update(user, (r) => { r.snippets = seal({ list }, `snippets:${user}`); });
const ownDevice = (s) => { if (s.publicMode) throw httpError(403, 'Change snippets on your own device, not a shared computer.'); };

export default [
  route('GET', '/prefs', ({ rec }) => rec?.prefs || {}),
  // Merge: a PUT may carry any of theme, look, themes, lang; omitted fields keep their stored value.
  route('PUT', '/prefs', async ({ user, body }) => {
    const b = await body(512 << 10), next = {};
    if (b.theme !== undefined) next.theme = String(b.theme || 'system').replace(/[^a-z-]/g, '').slice(0, 30);
    if (b.look !== undefined) next.look = cleanLook(b.look);
    if (b.themes !== undefined) next.themes = cleanThemes(b.themes);
    if (b.lang !== undefined) { if (!LANGS.includes(b.lang)) throw httpError(400, 'Unsupported language'); next.lang = b.lang; }
    let prefs = {};
    Users.update(user, (r) => { r.prefs = { ...(r.prefs || {}), ...next }; prefs = r.prefs; });
    return prefs;
  }),

  // { folders: [{ id, name, parent|null }], place: { "<upstream>:<device>": folderId }, memos: { "<upstream>" | "<upstream>:<device>": text } }
  route('GET', '/organizer', ({ rec }) => rec?.organizer || emptyOrganizer()),
  route('PUT', '/organizer', async ({ user, body }) => {
    const organizer = cleanOrganizer(await body(512 << 10));
    Users.update(user, (r) => { r.organizer = organizer; });
    return organizer;
  }),

  route('GET', '/snippets', ({ user, rec }) => snippetsOf(user, rec).sort((a, b) => a.name.localeCompare(b.name))),
  route('POST', '/snippets', async ({ user, s, body }) => {
    ownDevice(s);
    const b = await body(64 << 10), list = snippetsOf(user, Users.get(user));
    const name = String(b.name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80);
    const command = String(b.command ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').trim();
    if (!name || !command) throw httpError(400, 'Give the snippet a name and a command.');
    if (command.length > 8000) throw httpError(400, 'A snippet can be at most 8,000 characters long.');
    let item = b.id ? list.find((x) => x.id === b.id) : null;
    if (b.id && !item) throw httpError(404, 'This snippet no longer exists.');
    if (item) Object.assign(item, { name, command });
    else {
      if (list.length >= MAX_SNIPPETS) throw httpError(400, `At most ${MAX_SNIPPETS} snippets.`);
      list.push(item = { id: crypto.randomBytes(6).toString('hex'), name, command });
    }
    saveSnippets(user, list);
    return item;
  }),
  route('DELETE', '/snippets/:id', ({ user, s, params }) => { ownDevice(s); saveSnippets(user, snippetsOf(user, Users.get(user)).filter((x) => x.id !== params.id)); }),

  // Screen snapshots of remote desktops (small JPEGs taken by the viewer), shown on device cards.
  route('GET', '/thumbs', ({ user }) => Thumbs.forUser(user)),
  route('POST', '/thumbs/:upstream/:device', async ({ user, params, body }) => {
    if (!Upstreams.get(params.upstream, user)) throw httpError(404, 'Not found');
    const b = await body(400 << 10);
    if (typeof b.image !== 'string' || !/^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.image) || b.image.length > 300_000) throw httpError(400, 'Bad image');
    Thumbs.put(user, params.upstream, params.device.slice(0, 200), b.image);
  }),

  // Names of the other users, for the share picker.
  route('GET', '/directory', ({ user }) => Users.list().filter((n) => n !== user).sort()),
];
