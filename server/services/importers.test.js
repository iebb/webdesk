import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSessions } from './importers.js';

test('OpenSSH config: aliases, defaults skipped, groups, warnings', () => {
  const { format, items } = parseSessions(`
Host *
  User nobody
# group: Prod/Web
Host web1 web2
  HostName 10.0.0.5
  Port 2222
  User deploy
  IdentityFile ~/.ssh/id_ed25519
Host bastion
  HostName b.example.com
  ProxyJump jump
`, 'config');
  assert.equal(format, 'ssh_config');
  assert.deepEqual(items.map((i) => i.name), ['web1', 'web2', 'bastion']);
  assert.deepEqual(items[0].values, { host: '10.0.0.5', port: 2222, username: 'deploy' });
  assert.deepEqual(items[0].folder, ['Prod', 'Web']);
  assert.ok(items[0].warnings.includes('keyFile'));
  assert.ok(items[2].warnings.includes('jumpHost') && items[2].warnings.includes('noUser'));
});

test('OpenSSH config: a jump host in the same file is kept by name', () => {
  const { items } = parseSessions('Host bastion\n  HostName b.example.com\nHost inner\n  HostName 10.0.0.9\n  ProxyJump bastion\nHost chained\n  ProxyJump bastion,other\nHost direct\n  ProxyJump none\n', 'config');
  assert.deepEqual(items.map((i) => [i.name, i.jump, i.warnings.includes('jumpHost')]), [['bastion', undefined, false], ['inner', 'bastion', false], ['chained', undefined, true], ['direct', undefined, false]]);
});

test('Termius-style CSV with groups, quotes and protocols', () => {
  const { format, items } = parseSessions('Groups,Label,Tags,Hostname/IP,Protocol,Port,Username,Password\n"Home/NAS",nas,,192.168.1.2,ssh,22,admin,secret\nOffice,"PC, main",,pc.lan,rdp,,bob,\nX,tel,,t.lan,telnet,23,,\n', 'termius.csv');
  assert.equal(format, 'csv');
  assert.equal(items.length, 2, 'telnet skipped');
  assert.deepEqual(items[0].folder, ['Home', 'NAS']);
  assert.ok(items[0].warnings.includes('password'));
  assert.ok(!JSON.stringify(items).includes('secret'), 'passwords are never imported');
  assert.equal(items[1].kind, 'rdp'); assert.equal(items[1].name, 'PC, main');
});

test('PuTTY registry export', () => {
  const { format, items } = parseSessions(`Windows Registry Editor Version 5.00

[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Default%20Settings]
"HostName"=""

[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\My%20Server]
"HostName"="srv.example.com"
"PortNumber"=dword:00000016
"UserName"="root"
"Protocol"="ssh"
`);
  assert.equal(format, 'putty');
  assert.deepEqual(items.map((i) => [i.name, i.values.host, i.values.port, i.values.username]), [['My Server', 'srv.example.com', 22, 'root']]);
});

test('MobaXterm, .rdp and Remmina', () => {
  const moba = parseSessions('[Bookmarks]\nSubRep=\n[Bookmarks_1]\nSubRep=Lab\\Linux\nbox=#109#0%10.1.1.1%22%ops%%-1%-1%\nwin=#91#4%10.1.1.2%3389%admin%\n', 'x.mxtsessions');
  assert.deepEqual(moba.items.map((i) => [i.kind, i.values.host, i.folder.join('/')]), [['ssh', '10.1.1.1', 'Lab/Linux'], ['rdp', '10.1.1.2', 'Lab/Linux']]);
  const rdp = parseSessions('full address:s:pc.corp:3390\r\nusername:s:CORP\\alice\r\npassword 51:b:01000000D08C9DDF\r\n', 'Work PC.rdp');
  assert.deepEqual(rdp.items[0].values, { host: 'pc.corp', port: 3390, username: 'alice', domain: 'CORP' });
  assert.equal(rdp.items[0].name, 'Work PC'); assert.ok(rdp.items[0].warnings.includes('password'));
  const rem = parseSessions('[remmina]\nname=Pi\nprotocol=VNC\nserver=pi.lan:5901\ngroup=Home\n', 'pi.remmina');
  assert.deepEqual([rem.items[0].kind, rem.items[0].values.port, rem.items[0].folder], ['vnc', 5901, ['Home']]);
});

test('rejects junk hosts', () => {
  assert.equal(parseSessions('Host evil\n  HostName "a b; rm -rf /"\n').items.length, 0);
});
