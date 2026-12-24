// Live view of a host: CPU, memory, load, network, disks and processes. Nothing is installed there: one small
// shell script reads what the system already reports, once for every line it gets on its input, and it ends
// when the connection does. The browser asks for each sample, so nothing runs while its tab is hidden. Alerts
// (plugins/automation) ask for one a minute, without the processes.
//   browser -> gateway: {t:'sample', q?: process filter, sort: 'cpu' | 'mem'}
//   gateway -> browser: {t:'ready'} | {t:'host', name, os, kernel} | {t:'sample', ...summary()} | {t:'error', message}
import { send } from './connect.js';
import { sq } from './quote.js';

const SCRIPT = `: webdesk-monitor
export LC_ALL=C PATH="$PATH:/usr/sbin:/sbin"
echo @host; uname -n; uname -srm; sed -n "s/^PRETTY_NAME=//p" /etc/os-release 2>/dev/null; command -v sw_vers >/dev/null 2>&1 && echo "macOS $(sw_vers -productVersion)"
echo @end
while read -r want; do
if [ -r /proc/stat ] && [ -r /proc/meminfo ]; then
echo @cpu; head -n 1 /proc/stat
echo @cores; grep -c "^cpu[0-9]" /proc/stat
echo @mem; grep -E "^(MemTotal|MemFree|MemAvailable|Buffers|Cached|SwapTotal|SwapFree):" /proc/meminfo
echo @load; cat /proc/loadavg
echo @up; cat /proc/uptime
echo @net; cat /proc/net/dev 2>/dev/null
[ "$want" = q ] || { echo @ticks; cat /proc/[0-9]*/stat 2>/dev/null | awk '{ p = $1; sub(/^.*\\) /, ""); print p, $12 + $13 }'; }
else
echo @load; sysctl -n vm.loadavg
echo @cores; sysctl -n hw.ncpu
echo @memsize; sysctl -n hw.memsize 2>/dev/null || sysctl -n hw.physmem
echo @vmstat; command -v vm_stat >/dev/null 2>&1 && vm_stat
echo @swap; sysctl -n vm.swapusage 2>/dev/null
echo @boot; sysctl -n kern.boottime; date +%s
echo @netstat; netstat -ibn 2>/dev/null | grep "<Link#"
fi
echo @disk; df -Pkl 2>/dev/null || df -Pk 2>/dev/null
[ "$want" = q ] || { echo @ps; ps -A -o pid= -o user= -o pcpu= -o rss= -o args= 2>/dev/null | cut -c1-260 | head -n 4000; }
echo @end
done`;
export const MONITOR_COMMAND = `sh -c ${sq(SCRIPT)}`;

/** "@name" lines split the script's output into sections. */
export function sections(text) {
  const out = {}; let cur = null;
  for (const line of text.split('\n')) { if (/^@[a-z]+$/.test(line)) out[line.slice(1)] = cur = []; else if (cur && line.trim()) cur.push(line); }
  return out;
}

const KB = 1024, nums = (s) => String(s || '').trim().split(/\s+/).map(Number);
const VIRTUAL_NIC = /^(lo|docker|veth|br|virbr|tun|tap|utun|tailscale|wg|cni|flannel|cali|vnet|dummy|ifb|bond|team|awdl|llw|bridge|gif|stf|ap\d|anpi)/; // their traffic also passes a real one, or isn't on a network
const NOT_A_DISK = /^(tmpfs|devtmpfs|udev|overlay|none|shm|squashfs|efivarfs|devfs|map |\/dev\/(loop|sr)\d)/;

function memory(s) {
  if (s.mem) {
    const m = Object.fromEntries(s.mem.map((l) => { const [k, v] = l.split(':'); return [k, parseInt(v, 10) * KB]; }));
    const free = m.MemAvailable ?? (m.MemFree || 0) + (m.Buffers || 0) + (m.Cached || 0);
    return { total: m.MemTotal, used: m.MemTotal - free, swapTotal: m.SwapTotal || 0, swapUsed: (m.SwapTotal || 0) - (m.SwapFree || 0) };
  }
  const total = Number(s.memsize?.[0]) || 0, page = Number(/page size of (\d+)/.exec(s.vmstat?.[0])?.[1]) || 4096;
  const pages = (name) => Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec((s.vmstat || []).join('\n'))?.[1]) || 0;
  const swap = (name) => Number(new RegExp(`${name} = ([\\d.]+)M`).exec(s.swap?.[0])?.[1] || 0) * KB * KB;
  const used = (pages('Pages active') + pages('Pages wired down') + pages('Pages occupied by compressor')) * page;
  return { total, used: used || null, swapTotal: swap('total'), swapUsed: swap('used') };
}
/** Bytes received and sent since boot, over the real network interfaces. */
function traffic(s) {
  let rx = 0, tx = 0;
  for (const l of s.net || []) { const m = /^\s*([^\s:]+):\s*(.*)$/.exec(l); if (!m || VIRTUAL_NIC.test(m[1]) || m[1].includes('.')) continue; const v = nums(m[2]); rx += v[0] || 0; tx += v[8] || 0; }
  for (const l of s.netstat || []) { const v = l.trim().split(/\s+/); if (v.length < 11 || VIRTUAL_NIC.test(v[0])) continue; rx += Number(v[6]) || 0; tx += Number(v[9]) || 0; }
  return s.net || s.netstat?.length ? { rx, tx } : null;
}
function disks(lines = []) {
  const out = new Map();
  for (const l of lines) {
    const m = /^(.+?)\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+%\s+(\/.*)$/.exec(l); if (!m) continue;
    const [, device, size, used, avail] = m; let mount = m[5];
    if (!Number(size) || (NOT_A_DISK.test(device) && mount !== '/')) continue;
    if (mount === '/System/Volumes/Data') { mount = '/'; for (const [k, d] of out) if (d.mount === '/') out.delete(k); } // where a Mac keeps everything
    else if (/^\/(System|Library\/Developer)\//.test(mount) || (mount.startsWith('/Volumes/') && !Number(avail))) continue; // system and disk images, always full
    if (!out.has(device)) out.set(device, { mount, used: used * KB, total: (Number(used) + Number(avail)) * KB });
  }
  return [...out.values()].slice(0, 12);
}

/**
 * One sample for the browser. CPU and network are differences, so they need the sample before (prev, null at first).
 * -> { sample, next }: pass next as prev the next time.
 */
export function summary(s, prev, now, { q = '', sort = 'cpu', limit = 50 } = {}) {
  const cores = Number(s.cores?.[0]) || 1, load = nums((s.load?.[0] || '').replace(/[{}]/g, '')).slice(0, 3);
  const next = { at: now, net: traffic(s), ticks: new Map((s.ticks || []).map((l) => l.split(' ').map(Number))) };
  const secs = prev ? (now - prev.at) / 1000 : 0, rate = (k) => (secs > 0 && next.net && prev.net ? Math.max(0, next.net[k] - prev.net[k]) / secs : null);
  let cpu = null, share = null; // share: a process's ticks -> % of one core
  const counters = !!s.cpu?.[0];
  if (counters) {
    const v = nums(s.cpu[0].replace(/^cpu\s+/, '')).slice(0, 8);
    next.total = v.reduce((a, b) => a + b, 0); next.idle = v[3] + (v[4] || 0);
    const d = prev ? next.total - prev.total : 0;
    if (d > 0) { cpu = 100 * (1 - (next.idle - prev.idle) / d); share = (pid) => (prev.ticks.has(pid) && next.ticks.has(pid) ? Math.max(0, next.ticks.get(pid) - prev.ticks.get(pid)) / d * cores * 100 : 0); }
  }
  let procs = [];
  for (const l of s.ps || []) {
    const m = /^\s*(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)\s+(.*)$/.exec(l); if (!m || m[5].includes('webdesk-monitor')) continue;
    procs.push({ pid: Number(m[1]), user: m[2], cpu: counters ? share?.(Number(m[1])) ?? null : Number(m[3]), mem: Number(m[4]) * KB, cmd: m[5].trim() });
  }
  if (!counters && procs.length) cpu = procs.reduce((n, p) => n + p.cpu, 0) / cores; // no counters here: add the processes up
  const total = procs.length, find = String(q).toLowerCase();
  if (find) procs = procs.filter((p) => `${p.pid} ${p.user} ${p.cmd}`.toLowerCase().includes(find));
  const other = sort === 'mem' ? 'cpu' : 'mem', key = sort === 'mem' ? 'mem' : 'cpu';
  procs.sort((a, b) => b[key] - a[key] || b[other] - a[other]);
  const boot = Number(/sec = (\d+)/.exec(s.boot?.[0])?.[1]);
  return { next, sample: {
    cpu: cpu == null ? null : Math.min(100, Math.max(0, cpu)), cores, load, mem: memory(s), rx: rate('rx'), tx: rate('tx'), disks: disks(s.disk),
    uptime: s.up ? nums(s.up[0])[0] : boot ? Number(s.boot[1]) - boot : null, procs: procs.slice(0, limit), total, found: procs.length,
  } };
}

const MAX_BUFFER = 4 << 20, MIN_GAP_MS = 900, ONLY_UNIX = 'The monitor needs a Unix shell: it works with Linux, macOS and BSD hosts.';
/** Start the script. onPart gets each answer's sections, onEnd is called once with what went wrong ('' if it just ended). */
function run(conn, onPart, onEnd) {
  return new Promise((resolve, reject) => conn.exec(MONITOR_COMMAND, (err, s) => {
    if (err) return reject(new Error('Could not start the monitor: ' + err.message));
    let buf = '', known = false, over = false;
    const end = (why) => { if (over) return; over = true; onEnd(why); };
    s.setEncoding('utf8'); s.stderr.resume();
    s.on('data', (d) => {
      buf += d;
      if (buf.length > MAX_BUFFER) { s.close(); return end('The host sent more than the monitor can read.'); }
      for (let i; !over && (i = buf.indexOf('@end\n')) >= 0;) { const part = sections(buf.slice(0, i)); buf = buf.slice(i + 5); known = true; onPart(part); }
    });
    s.on('close', () => end(known ? '' : ONLY_UNIX));
    resolve(s);
  }));
}

export async function serveMonitor(ctx, ws, conn) {
  let prev = null, known = false, waiting = false, asked = 0, want = {}, s = null;
  const fail = (message) => { if (message) send(ws, { t: 'error', message }); if (ws.readyState <= 1) ws.close(1000); };
  ws.on('message', (d, bin) => {
    if (bin) return;
    let m; try { m = JSON.parse(d); } catch { return; }
    if (m.t !== 'sample' || !s || !known || waiting || Date.now() - asked < MIN_GAP_MS) return;
    waiting = true; asked = Date.now(); want = { q: String(m.q || '').slice(0, 100), sort: m.sort };
    s.write('\n');
  });
  try {
    s = await run(conn, (part) => {
      if (part.host) { const [name, kernel, os] = part.host; known = true; send(ws, { t: 'host', name, kernel, os: (os || '').replace(/"/g, '') }); send(ws, { t: 'ready' }); return; }
      const r = summary(part, prev, Date.now(), want); prev = r.next; waiting = false;
      send(ws, { t: 'sample', ...r.sample });
    }, fail);
  } catch (e) { fail(e.message); }
}

/** For alerts: figures of a host whenever sample() is called, over a connection that is already open. No processes. */
export async function watchHost(conn) {
  let prev = null, ready, answer = null, why = null;
  const known = new Promise((yes, no) => { ready = { yes, no }; });
  const end = (message) => { why ||= new Error(message || 'The connection was closed.'); ready.no(why); answer?.no(why); answer = null; try { conn.end(); } catch { /* closed */ } };
  conn.on('close', () => end()); known.catch(() => {});
  const s = await run(conn, (part) => {
    if (part.host) return ready.yes();
    const r = summary(part, prev, Date.now(), { limit: 0 }); prev = r.next; answer?.yes(r.sample); answer = null;
  }, end);
  await known;
  return { close: () => end(), sample: () => new Promise((yes, no) => { if (why) return no(why); answer = { yes, no }; s.write('q\n'); }) };
}
