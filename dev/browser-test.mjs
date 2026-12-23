// Browser tests: npm run test:browser. Walks through the real app in headless Chrome, with the demo data and
// stand-in SSH host of dev/demo/app.mjs, and fails on any step or on any error in the page.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { api, db, js, look, open, page, pageErrors, shop, signIn, size, sleep, ssh, type, until } from './demo/app.mjs';

let failed = 0;
async function step(name, fn) {
  const t = Date.now(), before = pageErrors.length;
  try { await fn(); assert.deepEqual(pageErrors.slice(before), [], 'errors in the page'); console.log(`✔ ${name} (${Date.now() - t} ms)`); }
  catch (e) {
    failed++; console.log(`✖ ${name}\n  ${e.message}`);
    if (process.env.OUT) { fs.mkdirSync(process.env.OUT, { recursive: true }); const { data } = await page.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(process.env.OUT, `failed-${failed}.png`), Buffer.from(data, 'base64')); }
  }
}
const q = (s) => `document.querySelector(${JSON.stringify(s)})`;
const click = async (s) => { await until(q(s)); await js(q(s) + '.click()'); };
const fill = (s, v) => js(`(()=>{const e=${q(s)};e.value=${JSON.stringify(v)};for(const t of ['input','change'])e.dispatchEvent(new Event(t,{bubbles:true}))})()`);
const screen = "document.querySelector('.xterm-rows')?.innerText.replace(/\\u00a0/g, ' ') || ''";
const shows = (re) => until(`${re}.test(${screen})`);
const focusTerm = () => js(q('.xterm-helper-textarea') + '.focus()');
const terminal = async (u, mode = 'terminal') => { await open(`/open/${u.id}/shell/${mode}`, q('.xterm-rows')); await shows(/web-1/); await focusTerm(); };

await size(1280, 800);
await look('mint');
const bastion = await ssh('Bastion', 'bastion');

await step('the sign-in page offers its choices', () => open('/', `${q('.auth-card')} && document.querySelectorAll('.auth-card .btn').length > 1`));
await signIn();

let inner;
await step('a connection can be added behind a jump host, and its terminal works through it', async () => {
  await open('/connections', q('.view, main'));
  await js("import('/app/views/connection-form.js').then((m) => m.pickKind())");
  await until("[...document.querySelectorAll('.kindpick b')].some((b) => b.textContent === 'SSH host')");
  await js("[...document.querySelectorAll('.kindpick button')].find((b) => b.querySelector('b').textContent === 'SSH host').click()");
  await until(q('#dlg [name=f_username]'));
  for (const [k, v] of [['name', 'Inner'], ['f_host', 'inner.example.com'], ['f_username', 'deploy'], ['f_password', 'demo'], ['f_hostKey', bastion.config.hostKey]]) await fill(`#dlg [name=${k}]`, v);
  await js(`(()=>{const s=${q('#dlg [name=f_jump]')}.parentNode.querySelector('select');s.value=${JSON.stringify(bastion.id)};s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await click('#dlg .btn.primary');
  await until(`!${q('#dlg')}.open`);
  inner = (await api('upstreams')).find((u) => u.name === 'Inner');
  assert.equal(inner.config.jump, bastion.id);
  await terminal(inner); await type('echo through-$((40+2))'); await shows(/through-42/);
});

await step('plain output is colored, and the setting turns it off', async () => {
  await type("clear; printf '10:20:30 ERROR db 10.0.0.5:5432 /var/log/app.log\\n日本語 WARN x\\n'");
  // The color of a word's first letter, on the last row that has it.
  const color = (word) => js(`(()=>{const r=[...document.querySelectorAll('.xterm-rows > div')].filter((x)=>x.textContent.includes(${JSON.stringify(word)})).pop();if(!r)return null;let n=r.textContent.indexOf(${JSON.stringify(word)});for(const s of r.children){if(n<s.textContent.length)return getComputedStyle(s).color;n-=s.textContent.length}})()`);
  const colors = async () => new Set([await color('ERROR db'), await color('10.0.0.5'), await color('/var/log'), await color('WARN x')]);
  for (let i = 0; i < 100 && (await colors()).size < 4; i++) await sleep(100);
  assert.equal((await colors()).size, 4);
  await js("document.documentElement.dataset.termhl='off';dispatchEvent(new Event('webdesk:look'))"); await sleep(300);
  assert.equal((await colors()).size, 1);
  await js("delete document.documentElement.dataset.termhl;dispatchEvent(new Event('webdesk:look'))");
});

await step('a snippet can be saved, put at the prompt, and run', async () => {
  await click('.capsule .tools button'); await click('.snip-head button');
  await fill('.snip [name=name]', 'Say hello'); await fill('.snip [name=command]', 'echo hello-$((1+1))'); await click('.snip form .primary');
  await until(q('.snip-use')); await click('.snip-use'); await shows(/echo hello-\$\(\(1\+1\)\)/); await sleep(300);
  assert.ok(!(await js(`/hello-2/.test(${screen})`)), 'not run yet');
  await focusTerm(); await type(''); await shows(/hello-2/);
  await type('clear'); await click('.snip-item .snip-acts button'); await shows(/hello-2/);
  assert.equal((await api('snippets')).length, 1);
});

await step('the monitor shows the host, live', async () => {
  await open(`/open/${inner.id}/shell/monitor`, "document.querySelectorAll('.mon-table tbody tr').length > 5 && /%/.test(document.querySelector('.mon-value').textContent)");
  await until("/%/.test(document.querySelectorAll('.mon-value')[1].textContent) && document.querySelector('.mon-disk') && /\\/s/.test(document.querySelectorAll('.mon-value')[3].textContent)");
  await fill('.mon-search', 'bash'); await until("[...document.querySelectorAll('.mon-table .cmd')].every((c) => /bash/.test(c.textContent)) && / \\/ /.test(document.querySelector('.mon-bar .muted').textContent)");
});

await step('the editor opens and saves a file on the host', async () => {
  await open(`/open/${inner.id}/shell/editor`, q('.ed-row'));
  await js(`(()=>{const i=${q('.ed-path')};i.value='~/shop';i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})()`);
  const row = "[...document.querySelectorAll('.ed-row')].find((r) => r.querySelector('.ed-name')?.textContent === 'README.md')";
  await until(row); await js(row + '.click()'); await until("[...document.querySelectorAll('.CodeMirror-line')].some((l) => /storefront/.test(l.textContent))"); await js(q('.CodeMirror') + '.CodeMirror.focus()');
  await page.send('Input.insertText', { text: 'edited ' });
  const m = process.platform === 'darwin' ? 4 : 2;
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, modifiers: m }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, modifiers: m });
  for (let i = 0; i < 50 && !/edited/.test(fs.readFileSync(path.join(shop, 'README.md'), 'utf8')); i++) await sleep(100);
  assert.match(fs.readFileSync(path.join(shop, 'README.md'), 'utf8'), /edited/);
  await until("[...document.querySelectorAll('.ed-root *')].some((e) => !e.children.length && e.textContent === 'Saved')"); // else leaving asks about unsaved changes
});

await step('a database query returns rows', async () => {
  const lite = await api('upstreams', 'POST', { kind: 'sqlite', name: 'Shop data', values: { sshConnection: bastion.id, path: db } });
  await open(`/open/${lite.id}/db/query`, q('.dbc-editor'));
  await fill('.dbc-editor', 'SELECT name FROM customers ORDER BY name'); await click('.dbc-bar .btn.primary');
  await until("document.querySelectorAll('.dbc-results tr').length === 7 && /Ann Lee/.test(document.querySelector('.dbc-results').innerText)");
});

await step('an SSH config is imported with its jump host', async () => {
  const text = 'Host gate\n  HostName gate.example.com\n  User deploy\nHost app\n  HostName 10.0.0.9\n  User deploy\n  ProxyJump gate\n';
  const { items } = await api('import/preview', 'POST', { files: [{ name: 'config', text }] });
  assert.equal((await api('import/apply', 'POST', { items })).created, 2);
  const all = await api('upstreams'), by = (n) => all.find((u) => u.name === n);
  assert.equal(by('app').config.jump, by('gate').id);
});

await step('every main screen opens on a phone without sideways scrolling', async () => {
  await size(390, 844, true);
  for (const [p, ready] of [['/resources', '.rcard'], ['/connections', '.row, .ccard, .card'], ['/activity', '.actpage'], ['/settings/appearance', '.tcard'], ['/admin', '.card']]) {
    await open(p, q(ready)); assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'), p);
  }
});

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
