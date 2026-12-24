// The demo webdesk used for the README screenshots and the browser tests: a real gateway with an empty data
// folder, a stand-in SSH host with a small git project and a database, and headless Chrome to drive it.
// Needs Google Chrome (or CHROME=…), git, python3 and sqlite3. Everything is made up and thrown away at the end.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import otplib from 'otplib';
import { startHost } from './host.mjs';
import { startModel } from './fake-model.mjs';
import { startShopApp } from './shop-app.mjs';
import { CDP } from '../../plugins/browser/server/cdp.js';

export const root = fileURLToPath(new URL('../..', import.meta.url));
const CHROME = process.env.CHROME || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'webdesk-demo-'))), data = path.join(tmp, 'data');
export const home = path.join(tmp, 'home');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const children = [];
process.on('exit', () => { for (const c of children) c.kill('SIGKILL'); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Chrome may still be writing */ } });

// ---------------- the made-up host: a small project with history, and a database ----------------
export const shop = path.join(home, 'shop');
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
export const db = path.join(home, 'shop.db');
execFileSync('sqlite3', [db], { input: `CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT, country TEXT);
CREATE TABLE orders(id INTEGER PRIMARY KEY, customer_id INTEGER, total_cents INTEGER, status TEXT, placed TEXT);
CREATE TABLE products(id INTEGER PRIMARY KEY, name TEXT, cents INTEGER, stock INTEGER);
INSERT INTO customers(name,country) VALUES('Ann Lee','CA'),('Ben Ortiz','ES'),('Chloe Martin','FR'),('Dev Patel','IN'),('Emma Olsen','NO'),('Farid Haddad','MA');
INSERT INTO products(name,cents,stock) VALUES('Teapot',2400,18),('Mug',900,140),('Kettle',5200,9);
INSERT INTO orders(customer_id,total_cents,status,placed) VALUES(1,12960,'paid','2026-11-02'),(2,5184,'shipped','2026-11-04'),(3,20736,'paid','2026-11-05'),(1,2592,'refunded','2026-11-09'),(4,15552,'shipped','2026-11-12'),(5,7776,'paid','2026-11-15'),(6,3888,'paid','2026-11-18'),(3,10368,'shipped','2026-11-21');` });

// ---------------- webdesk ----------------
const hostPort = 20000 + crypto.randomInt(10000), port = hostPort + 1;
// Previews are on another site than webdesk, unless DEMO_HOST puts webdesk next to them (such as desk.preview.localhost).
export const B = `http://${process.env.DEMO_HOST || '127.0.0.1'}:${port}`;
const { port: appPort } = await startShopApp();
export const host = await startHost({ home, port: hostPort, label: 'deploy@web-1', appPort });
process.env.WEBREMOTE_DATA_DIR = data;
const { Users } = await import('../../server/core/store.js');
const { hashPassword } = await import('../../server/auth/sessions.js');
const secret = otplib.authenticator.generateSecret(), password = crypto.randomBytes(18).toString('hex');
Users.set('ann', { password: hashPassword(password), totp: secret, role: 'admin', createdAt: Date.now() });
const srv = spawn(process.execPath, ['--import', new URL('preload.mjs', import.meta.url).href, path.join(root, 'server/index.js')], { env: { ...process.env, DEMO_PORT: String(hostPort), WEBREMOTE_PORT: String(port), ANTHROPIC_BASE_URL: await startModel(), WEBDESK_ALERT_EVERY_MS: '1000', WEBREMOTE_PUBLIC_URL: B, WEBDESK_PREVIEW_URL: `http://*.preview.localhost:${port}`, WEBREMOTE_INSECURE_COOKIE: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
children.push(srv);
await new Promise((r) => srv.stdout.on('data', (d) => { if (String(d).includes('[webdesk] http')) r(); }));
const login = await fetch(B + '/api/login', { method: 'POST', headers: { origin: B, 'Content-Type': 'application/json' }, body: JSON.stringify({ user: 'ann', password, totp: otplib.authenticator.generate(secret) }) });
export const cookie = login.headers.get('set-cookie').split(';')[0];
const me = await (await fetch(B + '/api/me', { headers: { cookie } })).json();
export const api = async (p, method = 'GET', body) => { const r = await fetch(B + '/api/' + p, { method, headers: { origin: B, cookie, 'X-CSRF-Token': me.csrf, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(`${p}: ${j.error}`); return j; };
await api('session/mode', 'POST', { publicMode: false, remember: false });
/** An SSH connection to the stand-in host, already trusted. */
export const ssh = (name, h, extra = {}) => api('upstreams', 'POST', { kind: 'ssh', name, values: { host: h + '.example.com', username: 'deploy', password: 'demo', hostKey: host.hostKey, ...extra } });

// ---------------- Chrome ----------------
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--disable-gpu', '--force-device-scale-factor=2', '--hide-scrollbars', '--user-data-dir=' + path.join(tmp, 'chrome'), 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
children.push(chrome);
export const cdp = CDP.fromPipe(chrome.stdio[3], chrome.stdio[4]);
const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
export const page = await cdp.attach(targetId);
await page.send('Page.enable'); await page.send('Runtime.enable');
export const pageErrors = [];
page.on('Runtime.exceptionThrown', (e) => { pageErrors.push(e.exceptionDetails.exception?.description || e.exceptionDetails.text); console.warn('page error:', pageErrors.at(-1)); });
export const js = async (expression) => { const r = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
export const until = async (expression, ms = 15000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(100)) if (await js(`!!(${expression})`).catch(() => false)) return; throw new Error('timed out: ' + expression); };
export const size = (width, height, mobile = false) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile });
export const open = async (p, ready) => { await page.send('Page.navigate', { url: B + p }); await sleep(300); await until(ready); await sleep(1200); };
export const look = (theme, more = {}) => api('prefs', 'PUT', { lang: 'en', look: { mode: 'fixed', theme, ...more } });
export const type = async (s) => { await page.send('Input.insertText', { text: s }); await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await sleep(700); };
/** Sign the browser in. */
export const signIn = () => { const [name, value] = cookie.split('='); return page.send('Network.setCookie', { name, value, url: B }); };
