// Per-user SSH key manager. Keys are imported (file/paste) or generated on the server, validated by
// keys.js and stored sealed (AES-256-GCM, bound to owner and key id). The browser only ever gets
// the name, type, fingerprint and public key. SSH connections can point at a key by id (keyRef);
// the key used is always the connection owner's, so sharing a connection never shares the key itself.
import crypto from 'node:crypto';
import ssh2 from 'ssh2';
import * as hooks from '#server/core/hooks.js';
import { JsonFile, seal, unseal, Users } from '#server/core/store.js';
import { inspectKey, generateKey } from './keys.js';

const store = new JsonFile('sshkeys.json', {}, { vital: true }); // user -> [{ id, name, type, bits, fingerprint, encrypted, publicKey, generated, createdAt, lastUsed, sealed }]
const MAX_KEYS = 50;
const err = (status, message) => Object.assign(new Error(message), { status });
const aad = (user, id) => `sshkey:${user}:${id}`;
const own = (user) => (Object.hasOwn(store.data, user) ? store.data[user] : []);
const cleanName = (n, fallback) => String(n || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) || fallback;
const view = ({ sealed, ...k }) => k;

// Keys go with their user, also when the plugin is turned off. Before 1.1.1 they stayed behind for the next
// person with the same name: remove those now.
hooks.on('user.remove', ({ user }) => { if (Object.hasOwn(store.data, user)) { delete store.data[user]; store.save(); } }, 'ssh');
export function dropOrphans() {
  if (!Users.list().length) return; // no user file at all: don't conclude anything from that
  let gone = 0;
  for (const [user, keys] of Object.entries(store.data)) {
    const left = Users.get(user) ? keys.filter((k) => k.createdAt >= Users.since(user)) : [];
    gone += keys.length - left.length;
    if (left.length) store.data[user] = left; else delete store.data[user];
  }
  if (gone) { store.save(); console.log(`[ssh] deleted ${gone} SSH key(s) of removed users`); }
}
dropOrphans();

function publicOf(pem, passphrase) {
  const p = ssh2.utils.parseKey(pem, passphrase || undefined);
  const k = Array.isArray(p) ? p[0] : p;
  return `${k.type} ${k.getPublicSSH().toString('base64')}`;
}
function add(user, rec, privateKey, passphrase) {
  const list = own(user);
  if (list.length >= MAX_KEYS) throw err(400, `At most ${MAX_KEYS} keys.`);
  if (list.some((k) => k.fingerprint === rec.fingerprint)) throw err(409, 'This key is already in your keys.');
  const id = crypto.randomBytes(6).toString('hex');
  const full = { id, ...rec, createdAt: Date.now(), lastUsed: null, sealed: seal({ privateKey, passphrase: passphrase || '' }, aad(user, id)) };
  store.data[user] = [...list, full]; store.save();
  return view(full);
}

export const list = (user) => own(user).map(view);

export function importKey(user, { name, privateKey, passphrase }) {
  const pem = String(privateKey || '').replace(/\r\n/g, '\n').trim() + '\n';
  const info = inspectKey(pem, passphrase);
  return add(user, { name: cleanName(name, info.type.replace(/^ssh-/, '') + ' key'), type: info.type, bits: info.bits, fingerprint: info.fingerprint, encrypted: info.encrypted, publicKey: publicOf(pem, passphrase), generated: false }, pem, passphrase);
}

export function generate(user, { name }) {
  const n = cleanName(name, 'webdesk key');
  const k = generateKey(`${user}-${n}`);
  return add(user, { name: n, type: k.info.type, bits: null, fingerprint: k.info.fingerprint, encrypted: false, publicKey: k.publicKey, generated: true }, k.privateKey, '');
}

export function rename(user, { id, name }) {
  const k = own(user).find((x) => x.id === id); if (!k) throw err(404, 'No such key.');
  k.name = cleanName(name, k.name); store.save(); return view(k);
}

export function remove(user, { id }) {
  const list = own(user); if (!list.some((x) => x.id === id)) throw err(404, 'No such key.');
  store.data[user] = list.filter((x) => x.id !== id); store.save(); return { ok: true };
}

/** The decrypted key for connecting (server side only). */
export function secret(user, id) {
  const k = own(user).find((x) => x.id === id); if (!k) return null;
  const s = unseal(k.sealed, aad(user, k.id));
  if (!k.lastUsed || Date.now() - k.lastUsed > 3_600_000) { k.lastUsed = Date.now(); store.trySave(); }
  return { privateKey: s.privateKey, passphrase: s.passphrase || undefined, info: view(k) };
}
