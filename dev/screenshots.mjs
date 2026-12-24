// Takes the README screenshots: node dev/screenshots.mjs   (needs Google Chrome, git, python3 and sqlite3)
// Drives Chrome through the real app with made-up data (dev/demo/app.mjs) and writes docs/images/*.webp.
// Set CHROME to use another browser, OUT for another folder.
import fs from 'node:fs';
import path from 'node:path';
process.env.DEMO_MONITOR = '1'; // a made-up server, not this computer
const { api, B, cdp, db, js, look, open, page, root, shop, signIn, size, sleep, ssh, type, until } = await import('./demo/app.mjs');

const OUT = process.env.OUT || path.join(root, 'docs/images');
const add = (kind, name, values) => api('upstreams', 'POST', { kind, name, values });
const web = await ssh('Storefront', 'web-1', { agentCommand: 'claude', agentDir: shop });
const ci = await ssh('Build runner', 'ci');
const dbHost = await ssh('Database host', 'db-1'), backup = await ssh('Backup server', 'backup'), nas = await ssh('NAS', 'nas');
const pc = await add('rdp', 'Office PC', { host: 'office-pc.example.com', username: 'ann' });
await add('vnc', 'Studio Mac', { host: 'studio-mac.example.com' });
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

fs.mkdirSync(OUT, { recursive: true });
const shot = async (name) => { const { data: d } = await page.send('Page.captureScreenshot', { format: 'webp', quality: 88 }); fs.writeFileSync(path.join(OUT, name + '.webp'), Buffer.from(d, 'base64')); console.log(name, Math.round(d.length * 0.75 / 1024) + ' KB'); };

await size(1360, 850);
await look('mint');
await open('/', "document.querySelector('.auth-card')"); await shot('sign-in');
await signIn();
await open('/resources', "document.querySelectorAll('.rcard').length > 4 && document.querySelectorAll('.rcard .dot.on').length > 3"); await shot('resources');
await open(`/open/${web.id}/shell/terminal`, "/web-1/.test(document.querySelector('.xterm-rows')?.innerText || '')");
await js("document.querySelector('.xterm-helper-textarea').focus()");
for (const c of ['cd shop', 'git log --oneline --graph --all', 'git status --short', 'git diff --color src/price.js']) await type(c);
await shot('terminal');
await type("clear; printf '2026-12-24 10:20:30 INFO  listening on 0.0.0.0:3000\\n2026-12-24 10:20:41 WARN  slow query on 10.0.0.5:5432, 812 ms\\n2026-12-24 10:21:02 ERROR write /var/log/app.log: No space left on device\\n203.0.113.9 - \"GET /api/items HTTP/1.1\" 200 512\\n203.0.113.9 - \"GET /admin HTTP/1.1\" 403 12\\n'");
await sleep(9000);
for (const [name, command] of [['Disk space', 'df -h'], ['Follow the app log', 'journalctl -fu app --since "10 min ago"'], ['Restart nginx', 'sudo nginx -t && sudo systemctl reload nginx'], ['Update packages', 'sudo apt update\nsudo apt upgrade']]) await api('snippets', 'POST', { name, command });
await js("document.querySelector('.capsule .tools button').click()"); await sleep(3000); await shot('snippets'); await js("document.querySelector('.capsule .end').click()"); await sleep(500);
await open(`/open/${web.id}/shell/monitor`, "document.querySelectorAll('.mon-table tbody tr').length > 5"); await sleep(60000); await shot('monitor');
await open(`/open/${web.id}/shell/preview`, "document.querySelectorAll('.pv-app').length > 3");
await js("[...document.querySelectorAll('.pv-app')].find((b) => /:3000/.test(b.textContent)).click()"); await until("document.querySelector('.pv-stage iframe')"); await sleep(2500);
const shopTab = await cdp.attach((await cdp.send('Target.getTargets')).targetInfos.find((x) => x.type === 'iframe').targetId);
await shopTab.send('Runtime.evaluate', { expression: "document.querySelector('form').requestSubmit()" }); await sleep(4000); await shot('preview');
await open(`/open/${web.id}/shell/docker`, "document.querySelectorAll('.dk-row').length > 6 && /%/.test(document.querySelector('.dk-num').textContent)"); await shot('containers');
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
await size(1360, 850); await api('admin/assistant', 'PUT', { enabled: true, apiKey: 'sk-ant-demo' }); // answered by dev/demo/fake-model.mjs
await api('admin/plugins/notify', 'PUT', { enabled: true, values: { url: 'https://hooks.example.com/demo', format: 'slack', tasks: false } });
const task = await api('plugins/automation/tasks', 'POST', { name: 'Morning check', prompt: 'Check the containers and their logs since yesterday. Tell me about errors that are new or happen often, with the likely cause.', connections: [web.id], exec: true, when: { kind: 'days', at: '08:00', days: [1, 2, 3, 4, 5], tz: Intl.DateTimeFormat().resolvedOptions().timeZone } });
await api(`plugins/automation/tasks/${task.id}/run`, 'POST', {}); await sleep(5000);
await open('/automation/tasks/' + task.id, "document.querySelectorAll('.auto-run li').length > 1"); await shot('tasks');
process.exit(0);
