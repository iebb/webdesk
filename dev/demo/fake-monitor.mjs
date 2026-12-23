// Answers the monitor's script (plugins/ssh/server/monitor.js) for a made-up Linux server, so screenshots never
// show the computer they were taken on.
const GB = 1024 ** 2, wave = (n, a, b) => Math.sin(n / a) * b; // sizes in KB, as Linux reports them
const PROCS = [['postgres', 1182, 9, 412, 'postgres: orders app 10.0.0.12(51544) SELECT'], ['deploy', 2310, 14, 286, 'node src/server.js'], ['deploy', 2311, 11, 274, 'node src/server.js'], ['www-data', 901, 3, 48, 'nginx: worker process'], ['www-data', 902, 2, 47, 'nginx: worker process'],
  ['redis', 1044, 2, 96, '/usr/bin/redis-server 127.0.0.1:6379'], ['postgres', 1101, 1, 188, '/usr/lib/postgresql/17/bin/postgres -D /var/lib/postgresql/17/main'], ['root', 812, 1, 74, '/usr/bin/containerd'], ['root', 640, 0, 61, '/usr/lib/systemd/systemd-journald'], ['deploy', 3120, 0, 38, 'tmux new-session -A -s webdesk claude'],
  ['root', 744, 0, 22, '/usr/sbin/sshd -D'], ['root', 1, 0, 13, '/sbin/init'], ['deploy', 3119, 0, 9, '-bash'], ['root', 702, 0, 6, '/usr/sbin/cron -f']];

export function fakeMonitor(stream) {
  let n = 0, last = Date.now() - 3000, busy = 0, idle = 0, rx = 9e9, tx = 2e10; const ticks = PROCS.map(() => 0);
  stream.write('@host\nweb-1\nLinux 6.12.0-1-amd64 x86_64\n"Debian GNU/Linux 13 (trixie)"\n@end\n');
  stream.on('data', (d) => {
    for (const c of String(d)) if (c === '\n') {
      n++; const secs = (Date.now() - last) / 1000; last = Date.now(); const cpu = 31 + wave(n, 3, 9) + wave(n, 1.3, 5), used = 4.9 * GB + wave(n, 6, 0.12 * GB);
      busy += cpu * 10; idle += (100 - cpu) * 10; rx += secs * (7e5 + wave(n, 2, 3e5)); tx += secs * (2.1e6 + wave(n, 2.6, 8e5));
      PROCS.forEach((p, i) => { ticks[i] += Math.max(0, p[2] + wave(n + i, 2, p[2] / 5)) * 10 / 4; });
      const net = (r, t) => `${Math.round(r)} 1 0 0 0 0 0 0 ${Math.round(t)} 1 0 0 0 0 0 0`;
      stream.write(`@cpu\ncpu ${Math.round(busy)} 0 0 ${Math.round(idle)} 0 0 0 0\n@cores\n4\n@mem\nMemTotal: ${8 * GB} kB\nMemAvailable: ${Math.round(8 * GB - used)} kB\nSwapTotal: ${2 * GB} kB\nSwapFree: ${Math.round(1.9 * GB)} kB\n@load\n${(1.32 + wave(n, 4, 0.3)).toFixed(2)} 1.18 0.97 2/214 4100\n@up\n3801600.10 1.0\n@net\neth0: ${net(rx, tx)}\n@ticks\n${PROCS.map((p, i) => `${p[1]} ${Math.round(ticks[i])}`).join('\n')}
@disk\n/dev/vda1 ${80 * GB} ${31 * GB} ${45 * GB} 41% /\n/dev/vdb1 ${200 * GB} ${171 * GB} ${19 * GB} 90% /var/lib/postgresql\n@ps\n${PROCS.map((p) => `${p[1]} ${p[0]} 0.0 ${p[3] * 1024} ${p[4]}`).join('\n')}\n@end\n`);
    }
  });
}
