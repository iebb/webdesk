import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatch, match, route } from './router.js';
import { httpError } from './io.js';

const reply = () => ({ headersSent: false, writableEnded: false, writeHead(code, head) { this.code = code; this.head = head; this.headersSent = true; }, end(b) { this.body = JSON.parse(b); this.writableEnded = true; } });
const run = async (routes, method, path, extra = {}) => { const res = reply(); const hit = await dispatch(routes, path.split('/').filter(Boolean), { req: { method }, res, ...extra }); return { hit, ...res }; };

test('match: literals, parameters, wildcard, method and length', () => {
  const r = route('GET', '/a/:id/b', () => {});
  assert.deepEqual(match(r, 'GET', ['a', 'x%2Fy', 'b']), { params: { id: 'x/y' }, rest: '' });
  assert.equal(match(r, 'POST', ['a', '1', 'b']), null);
  assert.equal(match(r, 'GET', ['a', '1']), null);
  assert.equal(match(r, 'GET', ['a', '1', 'b', 'c']), null);
  assert.equal(match(r, 'GET', ['a', '%', 'b']).params.id, '%'); // bad encoding is kept, not thrown
  assert.deepEqual(match(route('GET', '/p/:id/*', () => {}), 'GET', ['p', 'x', 'a%2Fb', 'c']), { params: { id: 'x' }, rest: 'a%2Fb/c' });
});

test('dispatch: replies, default body, custom status, admin gate, no match, errors', async () => {
  const routes = [
    route('GET', '/one', () => ({ a: 1 })), route('POST', '/one', () => {}), route('GET', '/made', ({ send }) => { send(201, { b: 2 }, { X: 'y' }); }),
    route('GET', '/secret', () => ({ s: 1 }), { admin: true }), route('GET', '/bad', () => { throw httpError(418, 'no', { hint: 1 }); }),
  ];
  let r = await run(routes, 'GET', '/one'); assert.deepEqual([r.hit, r.code, r.body], [true, 200, { a: 1 }]);
  r = await run(routes, 'POST', '/one'); assert.deepEqual(r.body, { ok: true });
  r = await run(routes, 'GET', '/made'); assert.deepEqual([r.code, r.body, r.head.X], [201, { b: 2 }, 'y']);
  r = await run(routes, 'GET', '/secret', { isAdmin: false }); assert.equal(r.code, 403);
  r = await run(routes, 'GET', '/secret', { isAdmin: true }); assert.equal(r.code, 200);
  assert.equal((await run(routes, 'GET', '/nope')).hit, false);
  await assert.rejects(run(routes, 'GET', '/bad'), (e) => e.status === 418 && e.extra.hint === 1);
});

test('the API: every admin route is admin-only and no two routes are the same', async () => {
  process.env.WEBREMOTE_DATA_DIR ||= (await import('node:fs')).mkdtempSync((await import('node:os')).tmpdir() + '/wd-routes-');
  const { routes } = await import('../api/index.js');
  for (const r of routes) if (r.segs[0] === 'admin') assert.equal(r.admin, true, r.segs.join('/'));
  const keys = routes.map((r) => `${r.method} /${r.segs.map((x) => (x[0] === ':' ? ':' : x)).join('/')}`);
  assert.deepEqual(keys.filter((k, i) => keys.indexOf(k) !== i), []);
});
