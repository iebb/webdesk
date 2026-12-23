import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { MONITOR_COMMAND, sections, summary } from './monitor.js';

const linux = (busy, idle, rx, ticks) => sections(`@cpu
cpu  ${busy} 0 0 ${idle} 0 0 0 0 50 0
@cores
4
@mem
MemTotal:        8000000 kB
MemFree:          500000 kB
MemAvailable:    2000000 kB
SwapTotal:       1000000 kB
SwapFree:         750000 kB
@load
0.50 0.40 0.30 2/300 999
@up
90061.50 1000.00
@net
Inter-|   Receive  |  Transmit
 face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed
    lo: 999999 1 0 0 0 0 0 0 999999 1 0 0 0 0 0 0
  eth0:${rx} 1 0 0 0 0 0 0 ${rx * 2} 1 0 0 0 0 0 0
docker0: 555555 1 0 0 0 0 0 0 555555 1 0 0 0 0 0 0
@ticks
10 ${ticks}
11 5
@disk
Filesystem     1024-blocks     Used Available Capacity Mounted on
tmpfs                98432     1392     97040       2% /run
/dev/vda2        1000 300 600 34% /
/dev/vda2        1000 300 600 34% /var/lib/docker/bind
/dev/vdb1        2000 1000 1000 50% /mnt/big disk
overlay          1000 300 600 34% /var/lib/docker/overlay2/x/merged
@ps
     10 www-data  0.1  2048 nginx: worker process
     11 root      9.9  9000 /usr/bin/thing --flag <b>
     12 root      0.0   100 sh -c : webdesk-monitor
`);

test('Linux: CPU, network and process shares come from two samples', () => {
  const a = summary(linux(1000, 9000, 1000, 100), null, 0);
  assert.deepEqual([a.sample.cpu, a.sample.rx, a.sample.procs[0].cpu], [null, null, null], 'nothing to compare with yet');
  const { sample: s } = summary(linux(1300, 9700, 5000, 200), a.next, 2000);
  assert.equal(Math.round(s.cpu), 30); assert.equal(s.cores, 4);
  assert.deepEqual([s.rx, s.tx], [2000, 4000], 'bytes per second, real interfaces only');
  assert.deepEqual(s.procs.map((p) => [p.pid, Math.round(p.cpu)]), [[10, 40], [11, 0]], '100 of 1000 ticks on 4 cores is 40% of one core; the monitor hides itself');
  assert.equal(s.procs[1].cmd, '/usr/bin/thing --flag <b>');
  assert.deepEqual(s.mem, { total: 8000000 * 1024, used: 6000000 * 1024, swapTotal: 1000000 * 1024, swapUsed: 250000 * 1024 });
  assert.deepEqual(s.disks, [{ mount: '/', used: 300 * 1024, total: 900 * 1024 }, { mount: '/mnt/big disk', used: 1000 * 1024, total: 2000 * 1024 }]);
  assert.deepEqual([s.load, s.uptime], [[0.5, 0.4, 0.3], 90061.5]);
});

test('processes can be sorted, filtered and limited', () => {
  const s = linux(1, 1, 1, 1);
  assert.deepEqual(summary(s, null, 0, { sort: 'mem' }).sample.procs.map((p) => p.pid), [11, 10]);
  const r = summary(s, null, 0, { q: 'WWW-data', limit: 1 }).sample;
  assert.deepEqual([r.found, r.total, r.procs[0].pid], [1, 2, 10]);
});

test('macOS: memory from vm_stat, the data volume shown as /', () => {
  const { sample: s } = summary(sections(`@load
{ 6.49 11.50 10.30 }
@cores
2
@memsize
1000000000
@vmstat
Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages active:                                 10000.
Pages wired down:                              5000.
Pages occupied by compressor:                  1000.
@swap
total = 2048.00M  used = 1024.00M  free = 1024.00M  (encrypted)
@boot
{ sec = 1000, usec = 5 } Mon Dec 21 16:32:49 2026
4600
@netstat
en0        1500  <Link#11>   aa:bb:cc:dd:ee:ff     10     0       7000       20     0       9000     0
@disk
/dev/disk3s1s1   1000 10 500 2% /
/dev/disk3s6     1000 20 500 4% /System/Volumes/VM
/dev/disk3s5     1000 400 500 45% /System/Volumes/Data
@ps
  1 root   50.0  1000 /sbin/launchd
  2 me     30.0  2000 /Applications/A B.app/x
`), null, 0);
  assert.equal(s.mem.used, 16000 * 16384); assert.equal(s.mem.swapUsed, 1024 * 1024 * 1024);
  assert.deepEqual([s.cpu, s.uptime, s.load[0]], [40, 3600, 6.49]);
  assert.deepEqual(s.disks, [{ mount: '/', used: 400 * 1024, total: 900 * 1024 }]);
});

test('odd or empty output never throws', () => {
  for (const text of ['', '@cpu\n@ps\nnonsense\n@disk\nx\n', '@mem\nMemTotal: x\n@load\n\n']) assert.ok(summary(sections(text), null, 0).sample);
});

test('the real script runs here, once per line, and ends with its input', { skip: process.platform === 'win32' }, async () => {
  const p = spawn('sh', ['-c', MONITOR_COMMAND]); let out = '';
  p.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
  p.stdin.end('\n\n');
  assert.equal(await new Promise((r) => p.on('close', r)), 0);
  const parts = out.split('@end\n'); assert.equal(parts.length, 4, 'the host, two samples, and nothing more');
  assert.ok(sections(parts[0]).host[0]);
  const { sample } = summary(sections(parts[2]), summary(sections(parts[1]), null, 0).next, 1000);
  assert.ok(sample.mem.total > 0 && sample.mem.used > 0 && sample.cores > 0 && sample.uptime > 0 && sample.disks.length && sample.procs.length, JSON.stringify(sample).slice(0, 400));
});
