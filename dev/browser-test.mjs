// Browser tests: npm run test:browser. Walks through the real app in headless Chrome, with the demo data and
// stand-in SSH host of dev/demo/app.mjs, and fails on any step or on any error in the page.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { api, B, cdp, db, home, js, look, open, page, pageErrors, shop, signIn, size, sleep, ssh, type, until } from './demo/app.mjs';

// Accessibility problems on the page: controls without a name, text that is hard to read, wrong roles.
// Cards and tabs are buttons that hold more buttons, which axe reports: known, and usable with the keyboard.
const axe = fs.readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');
const problems = async () => { await js(axe + ';0'); return js(`axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'], rules: { 'nested-interactive': { enabled: false } }, resultTypes: ['violations'] })
  .then((r) => r.violations.map((v) => v.id + ': ' + v.nodes.slice(0, 3).map((n) => n.target.join(' ') + ' ' + (n.any[0]?.message || '')).join(' | ')))`); };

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

await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__ws = []; window.WebSocket = class extends WebSocket { constructor(...a) { super(...a); __ws.push(this); } };' }); // to cut connections
await size(1280, 800);
await look('mint');
const bastion = await ssh('Bastion', 'bastion');

await step('the sign-in page offers its choices, readable in light and dark', async () => {
  for (const value of ['light', 'dark']) {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
    await open('/', `${q('.auth-card')} && document.querySelectorAll('.auth-card .btn').length > 1`); assert.deepEqual(await problems(), [], value);
  }
});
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
  let n = 0; for (let i = 0; i < 100 && n < 4; i++) { n = (await colors()).size; await sleep(100); }
  assert.equal(n, 4); await sleep(500);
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

await step('a terminal survives a lost connection, a closed tab and a reload, and ends when asked to', async () => {
  await terminal(inner); await type('clear; X=kept; echo before-$((40+2))'); await shows(/before-42/);
  await js('window.__n = __ws.length; __ws.at(-1).close()'); await type('echo $X-$((1+1))'); // typed while it reconnects
  await until('__ws.length > __n'); await shows(/before-42[^]*kept-2/);
  await js("window.__n = __ws.length; __ws.at(-1).onmessage = () => {}; document.dispatchEvent(new Event('visibilitychange'))"); // a connection that is dead without knowing it
  await until('__ws.length > __n', 20000); await focusTerm(); await type('echo $X-$((2+2))'); await shows(/kept-4/);
  await click('.stab .x:last-child'); await until("/still running/i.test(document.querySelector('#toast').textContent)");
  await until("[...document.querySelectorAll('.rcard')].some((c) => /Inner/.test(c.textContent) && /terminals? running/.test(c.textContent))");
  await terminal(inner); await shows(/kept-2/);
  const before = (await api(`upstreams/${inner.id}/devices`))[0].running; await click('.capsule .end');
  for (let i = 0; i < 50 && (await api(`upstreams/${inner.id}/devices`))[0].running >= before; i++) await sleep(100);
  assert.equal((await api(`upstreams/${inner.id}/devices`))[0].running, before - 1);
});

await step('containers: figures, logs that go on, a shell inside, stop and start', async () => {
  const row = (n) => `[...document.querySelectorAll('.dk-row')].find((r) => r.querySelector('b').textContent === '${n}')`, press = (n, i) => js(`${row(n)}.querySelectorAll('.acts button')[${i}].click()`);
  await open(`/open/${inner.id}/shell/docker`, `${row('worker')} && /98%/.test(${row('worker')}.textContent) && /unhealthy/.test(${row('worker')}.textContent)`);
  await press('worker', 0); await shows(/ECONNREFUSED/); await shows(/heartbeat/);
  await click('.dk-bar .filters button:last-child'); await shows(/container/); await focusTerm(); await type('echo in-$((20+3))'); await shows(/in-23/);
  await click('.dk-bar .ghost'); await until(row('web')); await js('window.confirm = () => true'); await press('web', 3); await until(`/Exited/.test(${row('web')}.textContent)`);
  await press('web', 1); await until(`/Up/.test(${row('web')}.textContent) && document.querySelector('.dk-head .muted').textContent.startsWith('7')`);
});

await step('alerts: a watched server shows its figures and what is wrong', async () => {
  await open('/automation', "document.querySelectorAll('.auto .switch').length > 1"); const row = "[...document.querySelectorAll('.auto .row')].find((r) => /Inner/.test(r.textContent) && r.querySelector('.switch'))";
  await js(`${row}.querySelector('.switch input').click()`); await until(`/Memory \\d+%/.test(${row}.textContent)`);
  await js(`${row}.querySelector('.iconbtn').click()`); await fill('#dlg [name=disk]', '1'); await click('#dlg .btn.primary');
  await until("/Inner: disk .* full/.test(document.querySelector('.auto-open')?.textContent || '')", 20000);
  await js(`${row}.querySelector('.switch input').click()`); await until("!document.querySelector('.auto-open')");
});

await step('a scheduled task is set up, runs, and says what needs attention', async () => {
  await api('admin/assistant', 'PUT', { enabled: true, apiKey: 'sk-ant-demo' });
  await open('/automation/tasks', q('.auto-examples')); await click('.auto-examples button'); await until(q('#dlg [name=conn]'));
  await js(`[...document.querySelectorAll('#dlg [name=conn]')].find((c) => c.parentNode.textContent === 'Inner').click()`); await fill('#dlg [name=at]', '07:30'); await click('#dlg .btn.primary');
  await until("/Every day at 07:30/.test(document.querySelector('.auto-task')?.textContent || '')"); await click('.auto-task .acts button');
  await until("/Needs attention/.test(document.querySelector('.auto-task').textContent)", 20000); await click('.auto-task .grow'); await until("/worker is unhealthy/.test(document.querySelector('.auto-run').textContent) && document.querySelectorAll('.auto-run li').length === 2");
  await click('.auto-run .btn'); await until("/ssh_exec/.test(document.querySelector('.timeline')?.textContent || '')");
});

await step('the monitor shows the host, live', async () => {
  await open(`/open/${inner.id}/shell/monitor`, "document.querySelectorAll('.mon-table tbody tr').length > 5 && /%/.test(document.querySelector('.mon-value').textContent)");
  await until("/%/.test(document.querySelectorAll('.mon-value')[1].textContent) && document.querySelector('.mon-disk') && /\\/s/.test(document.querySelectorAll('.mon-value')[3].textContent)");
  await fill('.mon-search', 'bash'); await until("[...document.querySelectorAll('.mon-table .cmd')].every((c) => /bash/.test(c.textContent)) && / \\/ /.test(document.querySelector('.mon-bar .muted').textContent)");
});

await step('a web app on the host opens in a preview, and stays out of webdesk', async () => {
  await open(`/open/${inner.id}/shell/preview`, "[...document.querySelectorAll('.pv-app')].some((a) => /grafana/.test(a.textContent))");
  await fill('.pv-bar input', '3000'); await js(`${q('.pv-bar')}.requestSubmit()`); await until(q('.pv-stage iframe'));
  // The frame is on another site, so it is a target of its own.
  let frame; for (let i = 0; i < 100 && !frame; i++) { const t = (await cdp.send('Target.getTargets')).targetInfos.find((x) => x.type === 'iframe' && /preview\.localhost/.test(x.url) && !/\.webdesk/.test(x.url)); if (t) frame = await cdp.attach(t.targetId); else await sleep(100); }
  assert.ok(frame, 'the app is shown');
  const inApp = async (expression) => { const r = await frame.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
  const untilApp = async (e) => { for (let i = 0; i < 100; i++) { if (await inApp(e).catch(() => false)) return; await sleep(100); } throw new Error('timed out in the app: ' + e); };
  await untilApp("!!document.querySelector('form')"); await inApp("document.querySelector('form').requestSubmit()");
  await untilApp("document.querySelector('#who')?.textContent === 'ann' && Number(document.querySelector('#live')?.textContent) > 24"); // its cookie, redirect and WebSocket work
  await inApp("document.querySelector('a[href=\"/products\"]').click()"); await until(`${q('.pv-bar input')}.value.endsWith('/products')`);
  // What a hostile app would try.
  assert.equal(await inApp("(()=>{try{return String(parent.document.title)}catch{return 'blocked'}})()"), 'blocked');
  assert.equal(await inApp("(()=>{try{top.location.href='https://example.com/';return 'left'}catch{return 'blocked'}})()"), 'blocked');
  assert.equal(await inApp(`fetch('${B}/api/me',{credentials:'include'}).then((r)=>r.text(),()=>'blocked')`), 'blocked');
  assert.equal(await inApp("document.cookie"), '');
  // The same app in a tab of its own.
  const link = await js(`${q('.pv-bar a')}.href`), { targetId } = await cdp.send('Target.createTarget', { url: link }), tab = await cdp.attach(targetId);
  let seen = ''; for (let i = 0; i < 100 && !/Teahouse/.test(seen); i++) { await sleep(100); seen = (await tab.send('Runtime.evaluate', { expression: 'location.host + " " + document.body?.innerText', returnByValue: true }).catch(() => ({}))).result?.value || ''; }
  assert.match(seen, /^p[a-z2-7]{25}\.preview\.localhost:\d+ Teahouse/); await cdp.send('Target.closeTarget', { targetId });
  await fill('.pv-bar input', '1'); await js(`${q('.pv-bar')}.requestSubmit()`); await sleep(1500);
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

await step('files: an upload asks before it replaces something, also inside folders, and a long folder scrolls', async () => {
  const read = (f) => fs.readFileSync(path.join(home, f), 'utf8'), bar = q('.fb-question'), status = q('.fb-status') + '.textContent';
  fs.mkdirSync(path.join(home, 'site/img'), { recursive: true }); for (const f of ['notes.txt', 'site/index.html', 'site/img/a.svg']) fs.writeFileSync(path.join(home, f), 'old');
  await open(`/open/${inner.id}/shell/files`, q('.fb-row[tabindex]'));
  // Chosen files, or a chosen folder: names with a slash.
  const upload = (names) => js(`(() => { const dir = ${names[0].includes('/')}, i = [...document.querySelectorAll('.fb input[type=file]')].find((x) => x.hasAttribute('webkitdirectory') === dir), d = new DataTransfer();
    for (const n of ${JSON.stringify(names)}) { const f = new File(['new'], n.split('/').pop()); if (dir) Object.defineProperty(f, 'webkitRelativePath', { value: n }); d.items.add(f); }
    Object.defineProperty(i, 'files', { value: dir ? ${JSON.stringify(names)}.map((n) => { const f = new File(['new'], n.split('/').pop()); Object.defineProperty(f, 'webkitRelativePath', { value: n }); return f; }) : [...d.files], configurable: true }); i.dispatchEvent(new Event('change')); delete i.files; })()`);
  const answer = async (label) => { await until(bar); const text = await js(bar + '.textContent'); assert.deepEqual(await problems(), []); await js(`[...${bar}.querySelectorAll('button')].find((b) => b.textContent === '${label}').click()`); return text; };

  await upload(['fresh.txt']); await until(`/Uploaded fresh/.test(${status})`); assert.equal(read('fresh.txt'), 'new'); assert.equal(await js(`!!${bar}`), false, 'nothing to ask');
  await upload(['notes.txt']); assert.match(await answer('Cancel'), /^notes\.txt already exists\. Replace it\?ReplaceCancel$/); await sleep(500); assert.equal(read('notes.txt'), 'old');
  await upload(['notes.txt', 'more.txt']); await answer('Skip'); await until(`/Uploaded more/.test(${status})`); assert.deepEqual([read('notes.txt'), read('more.txt')], ['old', 'new']);
  await upload(['notes.txt']); await answer('Replace'); await until(`/Uploaded notes/.test(${status})`); assert.equal(read('notes.txt'), 'new');
  await upload(['site/index.html', 'site/img/a.svg', 'site/img/b.svg', 'site/css/x.css']); assert.match(await answer('Skip'), /^2 files already exist, such as site\/index\.html/); await until(`/Uploaded 2 files/.test(${status})`);
  assert.deepEqual(['site/index.html', 'site/img/a.svg', 'site/img/b.svg', 'site/css/x.css'].map(read), ['old', 'old', 'new', 'new']);
  // On a phone every answer is on the screen too.
  await size(390, 844, true); await upload(['notes.txt', 'z.txt']); await until(bar);
  if (process.env.SHOW) { const { data } = await page.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(process.env.SHOW, Buffer.from(data, 'base64')); }
  assert.deepEqual(await js(`[...${bar}.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return [b.textContent, r.width > 30 && r.left >= 0 && r.right <= innerWidth]; })`), [['Replace', true], ['Skip', true], ['Cancel', true]]);
  await answer('Cancel'); await size(1280, 800);
  // A long folder scrolls to its last file.
  for (let n = 0; n < 60; n++) fs.writeFileSync(path.join(home, `z-${n}.log`), '');
  await open(`/open/${inner.id}/shell/files`, `document.querySelectorAll('.fb-row').length > 60`); await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 400, deltaX: 0, deltaY: 9000 });
  await until("[...document.querySelectorAll('.fb-row')].at(-1).getBoundingClientRect().bottom <= innerHeight");
  for (let n = 0; n < 60; n++) fs.unlinkSync(path.join(home, `z-${n}.log`));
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
  for (const [p, ready] of [['/resources', '.rcard'], ['/connections', '.row, .ccard, .card'], ['/activity', '.actpage'], ['/automation', '.auto .card'], ['/automation/tasks', '.auto .card'], ['/settings/appearance', '.tcard'], ['/admin', '#prevcard input']]) {
    await open(p, q(ready)); assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'), p);
  }
});

await step("on a phone, the session's own buttons cover nothing you need", async () => {
  const lite = (await api('upstreams')).find((u) => u.name === 'Shop data'), tool = (m) => `/open/${inner.id}/shell/${m}`, bad = [];
  for (let n = 0; n < 40; n++) fs.writeFileSync(path.join(home, `z-${n}.log`), '');
  // What a tap in the middle of each control would hit: the control, or the session's buttons on top of it? Files can be scrolled clear, so only the last one counts.
  const covered = () => js(`(() => { const bar = [...document.querySelectorAll('.capsule')].find((x) => x.offsetWidth);
    return [...bar.closest('.session').querySelectorAll('button, input, select, textarea, a')].filter((e) => { if (bar.contains(e) || !e.offsetWidth || e.closest('.fb-row:not(.fb-head):not(:last-child)')) return false;
      const r = e.getBoundingClientRect(); return bar.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)); }).map((e) => e.title || e.ariaLabel || e.textContent); })()`);
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); // the buttons are larger for a finger
  for (const [w, h] of [[390, 844], [320, 568]]) {
    await size(w, h, true);
    for (const [name, p, ready] of [['files', tool('files'), '.fb-row[tabindex]'], ['editor', tool('editor'), '.ed-row'], ['containers', tool('docker'), '.dk-row'], ['monitor', tool('monitor'), '.mon-table td'], ['preview', tool('preview'), '.pv-app'], ['database', `/open/${lite.id}/db/query`, '.dbc-editor']]) {
      await open(p, q(ready));
      if (name === 'editor') { // with a file open, and the list of files closed
        const file = "[...document.querySelectorAll('.ed-row')].find((r) => r.querySelector('.ed-name')?.textContent === 'z-1.log')";
        await js(`(()=>{const i=${q('.ed-path')};i.value='~';i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})()`);
        await until(file); await js(file + '.click()'); await until(q('.ed-tab')); await sleep(500);
      }
      if (name === 'files') { await js(q('.fb-list') + '.scrollTop = 1e6'); await sleep(200); }
      bad.push(...(await covered()).map((x) => `${w} ${name}: ${x}`));
    }
  }
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: false }); for (let n = 0; n < 40; n++) fs.unlinkSync(path.join(home, `z-${n}.log`));
  assert.deepEqual(bad, []);
});

await step('buttons and fields have names, and text can be read, on every main screen', async () => {
  const bad = [], seen = async (theme, pages) => {
    await look(theme);
    for (const [p, ready] of pages) { await open(p, q(ready)); bad.push(...(await problems()).map((x) => `${theme} ${p.replace(inner.id, 'x')}: ${x}`)); }
  };
  const tool = (m) => `/open/${inner.id}/shell/${m}`, some = [['/resources', '.rcard .dot.on'], ['/automation/tasks', '.auto-task .chip'], [tool('docker'), '.dk-row']];
  await size(1280, 800);
  await seen('light', [...some, ['/connections', '.card'], ['/activity', '.actrow'], ['/automation', '.auto .card'], ['/settings/account', '.card .row'], ['/settings/appearance', '.tcard'],
    ['/admin', '#prevcard input'], [tool('monitor'), '.mon-table td'], [tool('files'), '.fb-row[tabindex]'], [tool('preview'), '.pv-app']]);
  await seen('mint', some);
  assert.deepEqual(bad, []);
});

await step('on a shared computer a preview stays inside webdesk, and is forgotten when it closes', async () => {
  await size(1280, 800); await api('session/mode', 'POST', { publicMode: true });
  await open(`/open/${inner.id}/shell/preview`, q('.pv-app')); await fill('.pv-bar input', '3000'); await js(`${q('.pv-bar')}.requestSubmit()`);
  await until(`/allow-scripts/.test(${q('.pv-stage iframe')}?.sandbox) && !/downloads|popups/.test(${q('.pv-stage iframe')}.sandbox) && !${q('.pv-bar a')}`);
  const link = await js(`${q('.pv-stage iframe')}.src`), shared = await js(`fetch(${JSON.stringify(link.replace('frame=1&', ''))}, { redirect: 'manual' }).then((r) => r.status)`);
  assert.equal(shared, 403, 'no tab of its own');
  const id = /previews\/(p\w+)/.exec(link)[1], live = () => api('previews/' + id).then(() => true, (e) => !/ended/.test(e.message));
  assert.ok(await live()); await click('.capsule .end'); await until("[...document.querySelectorAll('body > iframe')].some((f) => /\\.webdesk\\/end/.test(f.src))"); await sleep(500);
  assert.ok(!(await live()), 'closed with its tab');
});

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
