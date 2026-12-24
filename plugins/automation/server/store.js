// What each user set up here: watched connections, open problems, history and scheduled tasks. Sealed on disk,
// because task texts and results can contain anything.
//   { watches: { <connection id>: { down, disk, mem, load } }, open: { <key>: problem }, history: [problem], tasks: [task] }
import { JsonFile, seal, unseal, Users } from '#server/core/store.js';

const file = new JsonFile('automation.json', {}, { vital: true }); // user -> sealed
const cache = new Map();
const aad = (user) => `automation:${user}`;
const empty = () => ({ watches: {}, open: {}, history: [], tasks: [] });

export function of(user) {
  if (!cache.has(user)) {
    let d = {}; try { if (Object.hasOwn(file.data, user)) d = unseal(file.data[user], aad(user)); } catch (e) { console.warn('[automation] could not read the data of one user:', e.message); }
    cache.set(user, { ...empty(), ...d });
  }
  return cache.get(user);
}
/** Does the user still have this task? */
export const has = (user, task) => !!Users.get(user) && of(user).tasks.includes(task);
export function save(user) { file.data[user] = seal(of(user), aad(user)); file.save(); }
/** Save what the plugin notes by itself, such as a result or the next time: a full disk must not stop the checks and tasks. */
export function note(user) { file.data[user] = seal(of(user), aad(user)); file.trySave(); }
export function remove(user) { cache.delete(user); if (Object.hasOwn(file.data, user)) { delete file.data[user]; file.save(); } }
/** Every user with something set up. Forgets users that no longer exist. */
export function users() {
  for (const u of Object.keys(file.data)) if (!Users.get(u)) remove(u);
  return Object.keys(file.data);
}
