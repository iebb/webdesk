// Takes the README screenshots: node dev/screenshots.mjs   (needs Google Chrome, git, python3 and sqlite3)
// Starts webdesk with made-up connections and a stand-in SSH host (dev/demo), drives Chrome through the
// real app, and writes docs/images/*.webp. Set CHROME to use another browser, OUT for another folder.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import otplib from 'otplib';
import { startHost } from './demo/host.mjs';
import { CDP } from '../plugins/browser/server/cdp.js';

const root = fileURLToPath(new URL('..', import.meta.url)), OUT = process.env.OUT || path.join(root, 'docs/images');
const CHROME = process.env.CHROME || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'webdesk-demo-'))), home = path.join(tmp, 'home'), data = path.join(tmp, 'data');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const children = [];
process.on('exit', () => { for (const c of children) c.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); });

// ---------------- the made-up host: a small project with history, and a database ----------------
const shop = path.join(home, 'shop');
for (const d of ['src', 'test', 'deploy']) fs.mkdirSync(path.join(shop, d), { recursive: true });
fs.mkdirSync(data);
let day = 9;
const git = (...a) => execFileSync('git', ['-c', 'user.name=Ann Lee', '-c', 'user.email=ann@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: shop, env: { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1', ...when() } });
const when = () => { const d = new Date(Date.now() - day * 86400_000).toISOString(); return { GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d }; };
const write = (f, s) => fs.writeFileSync(path.join(shop, f), s);
git('init', '-q', '-b', 'main');
write('package.json', '{\n  "name": "shop",\n  "version": "2.4.0",\n  "type": "module",\n  "scripts": {\n    "start": "node src/server.js",\n    "test": "node --test test/"\n  }\n}\n');
write('README.md', '# shop\n\nThe storefront API.\n');
write('src/server.js', "import http from 'node:http';\nimport { price } from './price.js';\n\nhttp.createServer((req, res) => {\n  const items = [{ name: 'Teapot', cents: 2400 }];\n  res.setHeader('Content-Type', 'application/json');\n  res.end(JSON.stringify(items.map((i) => ({ ...i, total: price(i) }))));\n}).listen(process.env.PORT || 3000);\n");
write('src/price.js', "const TAX = 0.08;\n\n/** Price of one cart item in cents, tax included. */\nexport function price(item) {\n  return Math.round(item.cents * (1 + TAX));\n}\n");
git('add', '.'); git('commit', '-qm', 'Storefront API');
write('test/price.test.js', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { price } from '../src/price.js';\n\ntest('adds tax', () => assert.equal(price({ cents: 1000 }), 1080));\n");
git('add', '.'); day = 6; git('commit', '-qm', 'Test prices');
git('checkout', '-qb', 'discounts');
write('deploy/nginx.conf', 'server {\n  listen 80;\n  server_name shop.example.com;\n\n  location / {\n    proxy_pass http://127.0.0.1:3000;\n    proxy_set_header Host $host;\n  }\n}\n');
git('add', '.'); day = 2; git('commit', '-qm', 'Add nginx config');
write('src/price.js', "const TAX = 0.08;\n\n/** Price of one cart item in cents, discount and tax included. */\nexport function price(item, { discount = 0 } = {}) {\n  if (discount < 0 || discount > 1) throw new RangeError('discount must be between 0 and 1');\n  const net = item.cents * (item.qty ?? 1) * (1 - discount);\n  return Math.round(net * (1 + TAX));\n}\n");
write('src/coupons.js', "export const coupons = new Map([\n  ['WELCOME10', 0.1],\n  ['SPRING25', 0.25],\n]);\n");
const db = path.join(home, 'shop.db');
execFileSync('sqlite3', [db], { input: `CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT, country TEXT);
CREATE TABLE orders(id INTEGER PRIMARY KEY, customer_id INTEGER, total_cents INTEGER, status TEXT, placed TEXT);
CREATE TABLE products(id INTEGER PRIMARY KEY, name TEXT, cents INTEGER, stock INTEGER);
INSERT INTO customers(name,country) VALUES('Ann Lee','CA'),('Ben Ortiz','ES'),('Chloe Martin','FR'),('Dev Patel','IN'),('Emma Olsen','NO'),('Farid Haddad','MA');
INSERT INTO products(name,cents,stock) VALUES('Teapot',2400,18),('Mug',900,140),('Kettle',5200,9);
INSERT INTO orders(customer_id,total_cents,status,placed) VALUES(1,12960,'paid','2026-11-02'),(2,5184,'shipped','2026-11-04'),(3,20736,'paid','2026-11-05'),(1,2592,'refunded','2026-11-09'),(4,15552,'shipped','2026-11-12'),(5,7776,'paid','2026-11-15'),(6,3888,'paid','2026-11-18'),(3,10368,'shipped','2026-11-21');` });

// ---------------- webdesk ----------------
const hostPort = 20000 + crypto.randomInt(10000), port = hostPort + 1, B = `http://127.0.0.1:${port}`;
const host = await startHost({ home, port: hostPort, label: 'deploy@web-1' });
process.env.WEBREMOTE_DATA_DIR = data;
const { Users } = await import('../server/core/store.js');
const { hashPassword } = await import('../server/auth/sessions.js');
const secret = otplib.authenticator.generateSecret(), password = crypto.randomBytes(18).toString('hex');
Users.set('ann', { password: hashPassword(password), totp: secret, role: 'admin', createdAt: Date.now() });
const srv = spawn(process.execPath, ['--import', new URL('demo/preload.mjs', import.meta.url).href, path.join(root, 'server/index.js')], { env: { ...process.env, DEMO_PORT: String(hostPort), WEBREMOTE_PORT: String(port), WEBREMOTE_INSECURE_COOKIE: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
children.push(srv);
await new Promise((r) => srv.stdout.on('data', (d) => { if (String(d).includes('[webdesk] http')) r(); }));
const login = await fetch(B + '/api/login', { method: 'POST', headers: { origin: B, 'Content-Type': 'application/json' }, body: JSON.stringify({ user: 'ann', password, totp: otplib.authenticator.generate(secret) }) });
const cookie = login.headers.get('set-cookie').split(';')[0];
const me = await (await fetch(B + '/api/me', { headers: { cookie } })).json();
const api = async (p, method = 'GET', body) => { const r = await fetch(B + '/api/' + p, { method, headers: { origin: B, cookie, 'X-CSRF-Token': me.csrf, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(`${p}: ${j.error}`); return j; };
await api('session/mode', 'POST', { publicMode: false, remember: false });
const add = (kind, name, values) => api('upstreams', 'POST', { kind, name, values });
const ssh = (name, h, extra = {}) => add('ssh', name, { host: h + '.example.com', username: 'deploy', password: 'demo', hostKey: host.hostKey, ...extra });
const web = await ssh('Storefront', 'web-1', { agentCommand: 'claude', agentDir: shop });
const ci = await ssh('Build runner', 'ci');
const dbHost = await ssh('Database host', 'db-1'), backup = await ssh('Backup server', 'backup'), nas = await ssh('NAS', 'nas');
const pc = await add('rdp', 'Office PC', { host: 'office-pc.example.com', username: 'ann' });
const mac = await add('vnc', 'Studio Mac', { host: 'studio-mac.example.com' });
await add('postgres', 'Orders', { host: 'db-1.example.com', username: 'readonly', database: 'orders' });
await add('redis', 'Session cache', { url: 'redis://cache.example.com:6379' });
const lite = await add('sqlite', 'Shop data', { sshConnection: 'Storefront', path: db });
await api('organizer', 'PUT', { folders: [{ id: 'prod', name: 'Production', parent: null }, { id: 'home', name: 'Home', parent: null }], place: { [`${dbHost.id}:shell`]: 'prod', [`${backup.id}:shell`]: 'prod', [`${nas.id}:shell`]: 'home' }, memos: { [`${web.id}:shell`]: 'Storefront API, deploys from main', [`${pc.id}:host`]: 'Wakes at 08:00 on weekdays' } });

// An agent doing real work over MCP, for the Activity page.
const token = (await api('agents/tokens', 'POST', { name: 'ops-agent', perms: ['read', 'exec', 'files'], connections: [web.id, ci.id], days: 7 })).token;
const mcp = (method, params) => fetch(B + '/mcp', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }).then((r) => r.json());
await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ops-agent', version: '1.0' } });
for (const [name, args] of [['ssh_exec', { connection: 'Storefront', command: 'cd ~/shop && git status --short --branch' }], ['ssh_exec', { connection: 'Storefront', command: 'cd ~/shop && git diff --stat' }], ['ssh_read_file', { connection: 'Storefront', path: path.join(shop, 'src/price.js') }], ['ssh_exec', { connection: 'Storefront', command: 'cd ~/shop && git log --oneline -3' }]]) {
  const r = await mcp('tools/call', { name, arguments: args }); if (r.result?.isError) throw new Error(name + ': ' + r.result.content[0].text);
}

// ---------------- Chrome ----------------
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--disable-gpu', '--hide-scrollbars', '--user-data-dir=' + path.join(tmp, 'chrome'), 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
children.push(chrome);
const cdp = CDP.fromPipe(chrome.stdio[3], chrome.stdio[4]);
const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
const page = await cdp.attach(targetId);
await page.send('Page.enable'); await page.send('Runtime.enable');
page.on('Runtime.exceptionThrown', (e) => console.warn('page error:', e.exceptionDetails.exception?.description || e.exceptionDetails.text));
const js = async (expression) => { const r = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const until = async (expression, ms = 15000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(100)) if (await js(expression).catch(() => false)) return; throw new Error('timed out: ' + expression); };
const size = (width, height, mobile = false) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile });
const open = async (p, ready) => { await page.send('Page.navigate', { url: B + p }); await sleep(300); await until(ready); await sleep(1200); };
const look = (theme, more = {}) => api('prefs', 'PUT', { lang: 'en', look: { mode: 'fixed', theme, ...more } });
const type = async (s) => { await page.send('Input.insertText', { text: s }); await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await sleep(700); };
fs.mkdirSync(OUT, { recursive: true });
const shot = async (name) => { const { data: d } = await page.send('Page.captureScreenshot', { format: 'webp', quality: 88 }); fs.writeFileSync(path.join(OUT, name + '.webp'), Buffer.from(d, 'base64')); console.log(name, Math.round(d.length * 0.75 / 1024) + ' KB'); };

await size(1360, 850);
await look('mint');
await open('/', "document.querySelector('.auth-card')"); await shot('sign-in');
const [name, value] = cookie.split('=');
await page.send('Network.setCookie', { name, value, url: B });
await open('/resources', "document.querySelectorAll('.rcard').length > 4 && document.querySelectorAll('.rcard .dot.on').length > 3"); await shot('resources');
await open(`/open/${web.id}/shell/terminal`, "/web-1/.test(document.querySelector('.xterm-rows')?.innerText || '')");
await js("document.querySelector('.xterm-helper-textarea').focus()");
for (const c of ['cd shop', 'git log --oneline --graph --all', 'git status --short', 'git diff --color src/price.js']) await type(c);
await shot('terminal');
await open(`/open/${web.id}/shell/editor`, "document.querySelector('.ed-row')");
await js("(()=>{const i=document.querySelector('.ed-path');i.value='~/shop';i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})()");
const row = (n) => `[...document.querySelectorAll('.ed-row')].find((r) => r.querySelector('.ed-name')?.textContent === '${n}')`;
await until(row('src')); await js(row('src') + '.click()'); await until(row('price.js')); await js(row('price.js') + '.click()');
await until("document.querySelector('.ed-tab')"); await js("document.querySelectorAll('.ed-stab')[1].click()");
await until("document.querySelectorAll('.ed-change').length > 1 && document.querySelector('.ed-logrow')"); await sleep(600); await shot('editor');
await open(`/open/${lite.id}/${encodeURIComponent((await api(`upstreams/${lite.id}/devices`))[0].id)}/query`, "document.querySelector('.dbc-editor') && !/Loading/.test(document.querySelector('.dbc-tree').innerText)");
await js(`(()=>{const e=document.querySelector('.dbc-editor');e.value="SELECT c.name, c.country, count(*) AS orders,\\n       sum(o.total_cents) / 100.0 AS total\\nFROM orders o JOIN customers c ON c.id = o.customer_id\\nGROUP BY c.id ORDER BY total DESC";document.querySelector('.dbc-bar .btn.primary').click()})()`);
await until("document.querySelectorAll('.dbc-results tr').length > 4"); await sleep(3000); await shot('database');
await open('/activity', "document.querySelector('.actrow')"); await js("[...document.querySelectorAll('.actrow')].find((r) => /ops-agent/.test(r.innerText)).click()"); await until("!document.querySelector('.actpage .skeleton') && /git/.test(document.querySelector('.actpage').innerText)"); await sleep(400); await shot('activity');
await open('/settings/appearance', "document.querySelectorAll('.tcard').length > 20"); await shot('themes');
await look('luna'); await open('/resources', "document.querySelectorAll('.rcard').length > 4"); await shot('theme-luna');
await look('light'); await open('/resources', "document.querySelectorAll('.rcard').length > 4"); await shot('resources-light');
await size(390, 844, true); await look('mint'); await open('/resources', "document.querySelectorAll('.rcard').length > 4"); await shot('phone');
host.close(); void mac; process.exit(0);
