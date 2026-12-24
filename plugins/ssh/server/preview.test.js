import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

process.env.WEBREMOTE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-pv-'));
const { parseAddress, parsePorts, PORTS_COMMAND } = await import('./preview.js');

test('addresses people type', () => {
  const a = (s) => { const { https, host, port, path: p } = parseAddress(s); return `${https ? 'https' : 'http'} ${host} ${port} ${p}`; };
  for (const [typed, want] of [['3000', 'http localhost 3000 /'], [':8080/admin?x=1#a', 'http localhost 8080 /admin?x=1#a'], ['localhost:5173', 'http localhost 5173 /'], ['8443', 'https localhost 8443 /'], ['http://localhost:8443/', 'http localhost 8443 /'],
    ['https://10.0.0.5', 'https 10.0.0.5 443 /'], ['nas.lan', 'http nas.lan 80 /'], ['[::1]:3000', 'http ::1 3000 /'], [' app.internal:81/a b ', 'http app.internal 81 /a%20b']]) assert.equal(a(typed), want, typed);
  for (const bad of ['', '   ', 'ftp://x', 'javascript:alert(1)', 'http://', '99999999', 'a b']) assert.throws(() => parseAddress(bad), /Type a port/, bad);
});

test('ports from ss, netstat and lsof', () => {
  assert.deepEqual(parsePorts(`State  Recv-Q Send-Q Local Address:Port  Peer Address:PortProcess
LISTEN 0      511        127.0.0.1:3000       0.0.0.0:*    users:(("node",pid=10,fd=20))
LISTEN 0      4096   127.0.0.53%lo:53         0.0.0.0:*
LISTEN 0      128          0.0.0.0:22         0.0.0.0:*
LISTEN 0      128             [::]:2222          [::]:*    users:(("sshd",pid=1,fd=3))
LISTEN 0      511                *:443              *:*
LISTEN 0      511         10.0.0.5:9000       0.0.0.0:*    users:(("php-fpm",pid=2,fd=3))
LISTEN 0      511            [::1]:3000          [::]:*
LISTEN 0      511   [fd00::1]:8081          [::]:*`), [{ address: 'localhost:3000', name: 'node' }, { address: '10.0.0.5:9000', name: 'php-fpm' }, { address: 'https://localhost:443', name: '' }, { address: '[fd00::1]:8081', name: '' }]);
  assert.deepEqual(parsePorts(`Active Internet connections (only servers)
tcp        0      0 0.0.0.0:8080            0.0.0.0:*               LISTEN      812/python3
tcp6       0      0 :::5432                 :::*                    LISTEN      -`), [{ address: 'localhost:8080', name: 'python3' }]);
  assert.deepEqual(parsePorts(`COMMAND     PID USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME
node      1234   me   21u  IPv6 0x1234567890abcdef      0t0  TCP *:5173 (LISTEN)
Code\\x20H 1235   me   21u  IPv4 0x1234567890abcdef      0t0  TCP 127.0.0.1:6000 (LISTEN)
tcp46      0      0  *.5173                 *.*                    LISTEN
tcp4       0      0  127.0.0.1.7000         *.*                    LISTEN`), [{ address: 'localhost:5173', name: 'node' }, { address: 'localhost:6000', name: 'Code H' }, { address: 'localhost:7000', name: '' }]);
  assert.deepEqual(parsePorts('nonsense LISTEN\n\nLISTEN'), []);
});

test('the real command finds an app that is running here', { skip: process.platform === 'win32' }, async () => {
  const s = http.createServer(); await new Promise((r) => s.listen(0, '127.0.0.1', r));
  try { assert.ok(parsePorts(execFileSync('sh', ['-c', PORTS_COMMAND], { encoding: 'utf8' })).some((p) => p.address === `localhost:${s.address().port}`)); } finally { s.close(); }
});
