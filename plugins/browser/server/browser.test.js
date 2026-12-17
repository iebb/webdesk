import test from 'node:test';
import assert from 'node:assert/strict';
import { checkUrl, isPrivateHost, isPrivateIp, parseAllowlist, hostAllowed, normalizeInput, resolvesPrivate } from './policy.js';
import { collectSnapshot } from './snapshot.js';
import { parseKey } from './keys.js';
import { tools } from './tools.js';

const self = { origins: ['https://desk.example.com'], port: '8443' };

test('only http(s) pages; dangerous schemes refused', () => {
  assert.equal(checkUrl('https://example.com/a?b=1', { self }), 'https://example.com/a?b=1');
  for (const u of ['file:///etc/passwd', 'chrome://settings', 'devtools://devtools/x', 'javascript:alert(1)', 'view-source:https://x.com', 'ftp://x.com', 'data:text/html,hi', 'about:blank', 'chrome-extension://abc/x'])
    assert.throws(() => checkUrl(u, { self }), /Only http and https/, u);
  assert.throws(() => checkUrl('not a url'), /not a valid URL/);
  assert.throws(() => checkUrl('https://user:pw@example.com'), /credentials/);
  assert.equal(checkUrl('data:text/html,hi', { allowData: true }), 'data:text/html,hi');
  assert.equal(checkUrl('about:blank', { allowBlank: true }), 'about:blank');
});

test('private network blocked unless allowed', () => {
  const priv = ['http://localhost/', 'http://LOCALHOST:3000', 'http://app.localhost', 'http://127.0.0.1', 'http://127.1/', 'http://2130706433/', 'http://0x7f000001/',
    'http://169.254.169.254/latest/meta-data/', 'http://metadata.google.internal/', 'http://10.0.0.5', 'http://192.168.1.1', 'http://172.20.0.1', 'http://100.100.100.200',
    'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[fd00:ec2::254]/', 'http://[fe80::1]/', 'http://0.0.0.0/', 'http://intranet/', 'http://printer.local/'];
  for (const u of priv) assert.throws(() => checkUrl(u, { self }), /private network/, u);
  for (const u of priv) assert.ok(checkUrl(u, { self, allowPrivate: true }), u);
  for (const u of ['https://8.8.8.8', 'http://[2606:4700::1111]/', 'https://172.32.0.1', 'https://example.com']) assert.ok(checkUrl(u, { self }), u);
  assert.equal(isPrivateIp('100.63.0.1'), false);
  assert.equal(isPrivateHost('example.com'), false);
});

test('the gateway itself is always refused', () => {
  assert.throws(() => checkUrl('https://desk.example.com/api/me', { self, allowPrivate: true }), /gateway itself/);
  assert.throws(() => checkUrl('http://127.0.0.1:8443/', { self, allowPrivate: true }), /gateway itself/);
  assert.throws(() => checkUrl('http://localhost:8443/', { self, allowPrivate: true }), /gateway itself/);
  assert.ok(checkUrl('http://127.0.0.1:3000/', { self, allowPrivate: true }));
  assert.ok(checkUrl('https://desk.example.com:444/', { self })); // different origin
});

test('agent allowlist', () => {
  const allowlist = parseAllowlist('example.com\n*.docs.io, https://news.site/path\n\n.Foo.ORG');
  assert.deepEqual(allowlist, ['example.com', 'docs.io', 'news.site', 'foo.org']);
  assert.ok(hostAllowed('www.example.com', allowlist));
  assert.ok(hostAllowed('docs.io', allowlist));
  assert.ok(!hostAllowed('evilexample.com', allowlist));
  assert.ok(!hostAllowed('example.com.evil.net', allowlist));
  assert.ok(hostAllowed('anything.net', []));
  assert.ok(checkUrl('https://a.example.com/', { self, allowlist, agent: true }));
  assert.throws(() => checkUrl('https://other.com/', { self, allowlist, agent: true }), /Agents may only open/);
  assert.ok(checkUrl('https://other.com/', { self, allowlist, agent: false })); // people aren't limited
});

test('address bar input', () => {
  assert.equal(normalizeInput('example.com'), 'https://example.com');
  assert.equal(normalizeInput('example.com/x?y'), 'https://example.com/x?y');
  assert.equal(normalizeInput('localhost:3000'), 'http://localhost:3000');
  assert.equal(normalizeInput('10.0.0.1:8080/x'), 'http://10.0.0.1:8080/x');
  assert.equal(normalizeInput('http://x.com'), 'http://x.com');
  assert.equal(normalizeInput('file:///etc'), 'file:///etc');
});

test('DNS names resolving to private addresses are detected', async () => {
  const lookup = async (h) => (h === 'rebind.test' ? [{ address: '127.0.0.1', family: 4 }] : [{ address: '93.184.216.34', family: 4 }]);
  assert.equal(await resolvesPrivate('rebind.test', lookup), true);
  assert.equal(await resolvesPrivate('public.test', lookup), false);
  assert.equal(await resolvesPrivate('10.1.2.3', lookup), true);
});

test('key specs', () => {
  assert.deepEqual(parseKey('Enter'), { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r', modifiers: 0 });
  assert.equal(parseKey('Control+a').modifiers, 2);
  assert.equal(parseKey('Control+a').text, undefined);
  assert.equal(parseKey('Shift+Tab').modifiers, 8);
  assert.equal(parseKey('esc').key, 'Escape');
  assert.equal(parseKey('x').text, 'x');
  assert.throws(() => parseKey('Hyper+x'), /modifier/);
  assert.throws(() => parseKey('Bogus'), /Unknown key/);
});

test('tool list: names, permissions, schemas', () => {
  const perms = Object.fromEntries(tools.map((t) => [t.name, t.perm]));
  assert.deepEqual(perms, { browser_navigate: 'exec', browser_snapshot: 'read', browser_click: 'exec', browser_type: 'exec', browser_press: 'exec', browser_scroll: 'exec', browser_screenshot: 'read', browser_evaluate: 'exec', browser_tabs: 'read' });
  for (const t of tools) { assert.equal(typeof t.handler, 'function'); assert.ok(t.inputSchema.properties); }
});

test('tools refuse when agents are off, and evaluate needs its own switch', async () => {
  const ctx = (config) => ({ upstream: { id: 'x1', name: 'B', config }, secrets: {}, session: { user: 'u', publicMode: false, role: 'admin' } });
  const nav = tools.find((t) => t.name === 'browser_navigate');
  await assert.rejects(nav.handler(ctx({ allowAgents: false }), { url: 'https://example.com' }, {}), /Agent control is turned off/);
  await assert.rejects(nav.handler(ctx({}), { url: 'file:///etc/passwd' }, {}), /Only http/);
  await assert.rejects(nav.handler(ctx({}), { url: 'http://169.254.169.254/' }, {}), /private network/);
  const ev = tools.find((t) => t.name === 'browser_evaluate');
  await assert.rejects(ev.handler(ctx({}), { expression: '1' }, {}), /evaluation by agents is off/);
});

// ---------------- snapshot script on a tiny fake DOM ----------------
function fakeDom(spec) {
  const mk = (s, parent) => {
    if (typeof s === 'string') return { nodeType: 3, textContent: s, parentNode: parent };
    const [tag, attrs = {}, ...kids] = s;
    const e = { nodeType: 1, tagName: tag.toUpperCase(), attrs, parentNode: parent, style: attrs.style || {},
      getAttribute: (a) => (a in attrs ? String(attrs[a]) : null),
      getBoundingClientRect: () => ({ width: attrs.style?.display === 'none' ? 0 : 100, height: 20 }),
      value: attrs.value, checked: !!attrs.checked, disabled: 'disabled' in attrs };
    e.childNodes = kids.map((k) => mk(k, e));
    const text = (n) => (n.nodeType === 3 ? n.textContent : n.style.display === 'none' ? '' : n.childNodes.map(text).join(' '));
    Object.defineProperty(e, 'innerText', { get: () => text(e) });
    Object.defineProperty(e, 'textContent', { get: () => text(e) });
    const all = (n) => n.childNodes.filter((c) => c.nodeType === 1).flatMap((c) => [c, ...all(c)]);
    e.querySelector = (sel) => all(e).find((c) => sel.split(',').some((p) => {
      const m = /^([a-z0-9]*)(?:\[([a-z-]+)(?:=([^\]]+))?\])?$/i.exec(p.trim());
      return m && (!m[1] || c.tagName === m[1].toUpperCase()) && (!m[2] || m[2] in c.attrs);
    })) || null;
    return e;
  };
  const body = mk(['body', {}, ...spec]);
  const doc = { body, title: 'Fake page', baseURI: 'https://site.test/', documentElement: { scrollHeight: 1600 }, getElementById: () => null };
  const win = { location: { href: 'https://site.test/home', origin: 'https://site.test' }, innerWidth: 1280, innerHeight: 800, scrollY: 0, getComputedStyle: (e) => ({ display: e.style.display || 'block', visibility: 'visible', opacity: '1', overflow: 'visible' }) };
  return { doc, win };
}

test('snapshot outline: shape, refs and visibility', () => {
  const { doc, win } = fakeDom([
    ['h1', {}, 'Welcome'],
    ['p', {}, 'Some ', ['b', {}, 'intro'], ' text'],
    ['nav', {}, ['a', { href: '/docs' }, 'Docs'], ['a', { href: 'https://other.test/x' }, 'Other']],
    ['div', { style: { display: 'none' } }, ['button', {}, 'Hidden']],
    ['form', {}, ['input', { name: 'q', placeholder: 'Search', value: 'cats' }], ['input', { type: 'password', name: 'pw', value: 'secret' }], ['input', { type: 'checkbox', checked: true, 'aria-label': 'Remember' }], ['input', { type: 'hidden', name: 'csrf' }], ['button', {}, 'Go']],
    ['div', { role: 'button', 'aria-label': 'Menu' }],
    ['script', {}, 'var x = 1'],
  ]);
  const r = collectSnapshot(20000, doc, win);
  assert.deepEqual(Object.keys(r).sort(), ['refs', 'text', 'title', 'truncated', 'url', 'viewport']);
  assert.equal(r.title, 'Fake page');
  assert.equal(r.url, 'https://site.test/home');
  assert.equal(r.truncated, false);
  assert.deepEqual(r.viewport, { width: 1280, height: 800, scrollY: 0, scrollHeight: 1600 });
  assert.equal(r.refs, 7);
  const lines = r.text.split('\n');
  assert.ok(lines.includes('heading1 "Welcome"'), r.text);
  assert.ok(lines.includes('Some intro text'), r.text);
  assert.ok(r.text.includes('[1] link "Docs" → /docs'), r.text);
  assert.ok(r.text.includes('[2] link "Other" → https://other.test/x'), r.text);
  assert.ok(r.text.includes('[3] textbox "Search" value="cats"'), r.text);
  assert.ok(r.text.includes('[4] textbox "pw" type=password value="••••"'), r.text);
  assert.ok(!r.text.includes('secret'));
  assert.ok(r.text.includes('[5] checkbox "Remember" checked'), r.text);
  assert.ok(r.text.includes('[6] button "Go"'), r.text);
  assert.ok(r.text.includes('[7] button "Menu"'), r.text);
  assert.ok(!r.text.includes('Hidden') && !r.text.includes('var x') && !r.text.includes('csrf'));
  assert.equal(win.__wdRefs.get(6).tagName, 'BUTTON');
});

test('snapshot is capped', () => {
  const { doc, win } = fakeDom(Array.from({ length: 500 }, (_, i) => ['p', {}, 'paragraph number ' + i + ' with some words in it']));
  const r = collectSnapshot(2000, doc, win);
  assert.equal(r.truncated, true);
  assert.ok(r.text.length <= 2000);
});
