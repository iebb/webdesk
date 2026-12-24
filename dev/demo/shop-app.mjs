// The web app of the made-up host, for previews: pages, a sign-in with a cookie, and live numbers over a WebSocket.
// It behaves like many real apps do: it forbids framing and redirects to its own full address.
import http from 'node:http';
import { WebSocketServer } from 'ws';

const ORDERS = [['#1048', 'Chloe Martin', 'Teapot, Mug', '$33.60', 'shipped'], ['#1047', 'Farid Haddad', 'Mug × 4', '$38.88', 'paid'], ['#1046', 'Emma Olsen', 'Kettle', '$56.16', 'paid'], ['#1045', 'Dev Patel', 'Teapot × 6', '$155.52', 'shipped'], ['#1044', 'Ann Lee', 'Teapot', '$25.92', 'refunded'], ['#1043', 'Ben Ortiz', 'Mug × 2, Teapot', '$45.36', 'shipped']];
const CSS = 'body{margin:0;font:15px/1.5 system-ui,sans-serif;color:#26221c;background:#faf7f2}header{display:flex;align-items:center;gap:26px;padding:16px 32px;background:#fff;border-bottom:1px solid #eadfce}header b{font-size:19px;color:#b4532a}header a{color:inherit;text-decoration:none}header span{margin-left:auto;color:#7a6f60}main{max-width:960px;margin:0 auto;padding:30px 32px}h1{font-size:24px;margin:0 0 18px}.k{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-bottom:26px}.k div{background:#fff;border:1px solid #eadfce;border-radius:12px;padding:16px 18px}.k strong{display:block;font-size:27px}.k small{color:#7a6f60}table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #eadfce;border-radius:12px;overflow:hidden}td,th{text-align:left;padding:11px 18px;border-bottom:1px solid #f1e8da}th{font-size:12.5px;color:#7a6f60}i{font-style:normal;font-size:12.5px;padding:2px 10px;border-radius:99px;background:#e5f2e6;color:#2d6a33}i.paid{background:#e8eefb;color:#2c4f9e}i.refunded{background:#f8e6e1;color:#a03d1d}form{display:grid;gap:12px;max-width:280px}input,button{font:inherit;padding:9px 12px;border-radius:8px;border:1px solid #d9cbb5}button{background:#b4532a;color:#fff;border:0}';
const page = (who, body) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Teahouse</title><style>${CSS}</style><header><b>Teahouse</b><a href="/">Orders</a><a href="/products">Products</a><a href="/customers">Customers</a><span id="who">${who || ''}</span></header><main>${body}</main>`;
const orders = `<h1>Orders</h1><div class="k"><div><strong id="live">–</strong><small>visitors now</small></div><div><strong>$355.44</strong><small>this week</small></div><div><strong>2</strong><small>to ship</small></div></div>
<table><tr><th>Order</th><th>Customer</th><th>Items</th><th>Total</th><th>Status</th></tr>${ORDERS.map(([a, b, c, d, e]) => `<tr><td>${a}<td>${b}<td>${c}<td>${d}<td><i class="${e}">${e}</i></tr>`).join('')}</table>
<script>const w=new WebSocket(location.origin.replace(/^http/,'ws')+'/live');w.onmessage=(e)=>{document.getElementById('live').textContent=e.data}</script>`;

export async function startShopApp() {
  const server = http.createServer((q, s) => {
    const user = /(?:^|; )user=(\w+)/.exec(q.headers.cookie || '')?.[1];
    s.setHeader('X-Frame-Options', 'DENY'); s.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (q.url === '/login' && q.method === 'POST') { q.resume(); s.writeHead(302, { 'Set-Cookie': 'user=ann; Path=/; HttpOnly; SameSite=Lax', Location: `http://${q.headers.host}/` }); return s.end(); }
    if (!user) { s.end(page('', '<h1>Sign in</h1><form method="post" action="/login"><input name="user" value="ann"><button>Sign in</button></form>')); return; }
    s.end(page(user, q.url === '/' ? orders : `<h1>${q.url.slice(1)}</h1>`));
  });
  const wss = new WebSocketServer({ server, path: '/live' });
  wss.on('connection', (ws) => { let n = 24; ws.send(String(n)); const t = setInterval(() => ws.send(String(++n)), 1000); ws.on('close', () => clearInterval(t)); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port };
}
/** What the host answers when asked for its listening ports, so screenshots never show this computer's. */
export const fakePorts = `LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=2310,fd=20))\nLISTEN 0 511 0.0.0.0:80 0.0.0.0:* users:(("nginx",pid=901,fd=6))\nLISTEN 0 4096 127.0.0.1:9090 0.0.0.0:* users:(("prometheus",pid=1410,fd=7))\nLISTEN 0 4096 127.0.0.1:3001 0.0.0.0:* users:(("grafana",pid=1422,fd=9))\nLISTEN 0 4096 0.0.0.0:9443 0.0.0.0:* users:(("portainer",pid=1502,fd=4))\n`;
