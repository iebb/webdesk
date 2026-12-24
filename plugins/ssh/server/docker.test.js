import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.WEBREMOTE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-docker-'));
const { containers, stats, whyNot } = await import('./docker.js');
const id = (c) => c.repeat(64);
const row = (o) => JSON.stringify({ ID: id('a'), Names: 'x', Image: 'nginx', State: 'running', Status: 'Up 2 hours', Ports: '', Labels: '', ...o });

test('containers: grouped by Compose project, with their state and published ports', () => {
  const list = containers([
    row({ ID: id('b'), Names: 'lonely', State: 'exited', Status: 'Exited (1) 3 days ago' }),
    row({ ID: id('c'), Names: 'shop-web-1', Image: 'nginx:1.29@sha256:' + id('d'), Status: 'Up 3 hours (unhealthy)', Ports: '443/tcp, 0.0.0.0:80->80/tcp, [::]:80->80/tcp, 127.0.0.1:9000-9001->9000-9001/tcp', Labels: 'maintainer=a,b,com.docker.compose.project=shop,com.docker.compose.service=web,x=1' }),
    row({ ID: id('e'), Names: 'shop-api-1', Labels: 'com.docker.compose.project=shop,com.docker.compose.service=api' }),
    'WARNING: something', row({ ID: 'not-an-id; rm -rf /' }),
  ].join('\n'));
  assert.deepEqual(list.map((c) => [c.name, c.project, c.service, c.state, c.bad]), [['shop-api-1', 'shop', 'api', 'running', false], ['shop-web-1', 'shop', 'web', 'running', true], ['lonely', '', '', 'exited', false]]);
  assert.deepEqual([list[1].image, list[1].ports], ['nginx:1.29', ['80', '9000-9001']]);
});
test('figures in every unit docker prints', () => {
  const s = stats(['{"ID":"aaaaaaaaaaaa","CPUPerc":"12.50%","MemUsage":"54.07MiB / 900MiB"}', '{"Container":"' + id('b') + '","CPUPerc":"--","MemUsage":"1.5GB / 2GiB"}', '{"ID":"cccccccccccc","CPUPerc":"0.00%","MemUsage":"0B / 0B"}'].join('\n'));
  assert.deepEqual(s, { aaaaaaaaaaaa: { cpu: 12.5, mem: 56696504, limit: 943718400 }, bbbbbbbbbbbb: { cpu: 0, mem: 1500000000, limit: 2147483648 }, cccccccccccc: { cpu: 0, mem: 0, limit: 0 } });
});
test('why there is no list', () => {
  assert.equal(whyNot('missing').why, 'missing');
  assert.equal(whyNot('error permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock').why, 'denied');
  assert.equal(whyNot('error Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?').why, 'off');
  assert.deepEqual(whyNot('error boom'), { why: 'other', detail: 'boom' });
});
