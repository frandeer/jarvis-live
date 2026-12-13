import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMacStatus, openMacApp } from '../mac.mjs';

const core = (user, idle) => ({ times: { user, nice: 0, sys: 0, idle, irq: 0 } });

test('Mac status calculates recent CPU and memory percentages, warming and expiring samples', async () => {
  let time = 0, reads = 0;
  const samples = [
    [core(100, 100), core(100, 100)],
    [core(150, 130), core(140, 160)],
    [core(200, 180), core(190, 210)],
    [core(250, 230), core(240, 260)],
  ];
  const status = createMacStatus({
    now: () => time,
    readCpus: () => samples[reads++],
    readFree: () => 4,
    readTotal: () => 10,
    readUptime: () => 3661.5,
    platform: 'linux',
  });
  assert.deepEqual(await status(), { cpu: null, memory: 60, memoryUsed: 6, memoryTotal: 10, uptime: 3661.5 });
  time = 250;
  assert.equal((await status()).cpu, null);
  assert.equal(reads, 1);
  time = 1000;
  assert.equal((await status()).cpu, 50);
  time = 1100;
  assert.equal((await status()).cpu, 50);
  assert.equal(reads, 2);
  time = 12000;
  assert.equal((await status()).cpu, null);
  time = 13000;
  assert.equal((await status()).cpu, 50);
});

test('CPU samples with changed cores or no elapsed CPU time do not produce invalid percentages', async () => {
  let time = 0, reads = 0;
  const samples = [[core(10, 10)], [core(10, 10)], [core(20, 20), core(20, 20)], [core(15, 15), core(15, 15)]];
  const status = createMacStatus({ now: () => time, readCpus: () => samples[reads++], readFree: () => 5, readTotal: () => 10, readUptime: () => 1, platform: 'linux' });
  assert.equal((await status()).cpu, null);
  time += 1000; assert.equal((await status()).cpu, null);
  time += 1000; assert.equal((await status()).cpu, null);
  time += 1000; assert.equal((await status()).cpu, null);
});

test('only the six app IDs invoke open with a fixed bundle ID and no shell', async () => {
  const apps = new Map([
    ['finder', 'com.apple.finder'], ['safari', 'com.apple.Safari'], ['notes', 'com.apple.Notes'],
    ['calendar', 'com.apple.iCal'], ['calculator', 'com.apple.calculator'], ['music', 'com.apple.Music'],
  ]);
  const calls = [];
  const launch = (file, args, options, done) => { calls.push({ file, args, options }); queueMicrotask(() => done(null)); };
  for (const [id, bundle] of apps) {
    assert.deepEqual(await openMacApp(id, launch), { status: 200, body: { ok: true } });
    assert.deepEqual(calls.at(-1), { file: '/usr/bin/open', args: ['-b', bundle], options: { timeout: 10000 } });
  }
  for (const id of ['Finder', 'constructor', '__proto__', '../finder', 'finder%2f..', 'finder;open', '']) {
    const result = await openMacApp(id, launch);
    assert.equal(result.status, 404);
    assert.match(result.body.error, /앱/);
  }
  assert.equal(calls.length, apps.size);
  assert.deepEqual((await openMacApp('finder', (_file, _args, _options, done) => done(new Error('private diagnostics')))).body, { error: '앱을 여는 데 실패했습니다.' });
  assert.equal((await openMacApp('finder', () => { throw new Error('private diagnostics'); })).status, 500);
});

async function testServer(t) {
  const root = await mkdtemp(join(tmpdir(), 'aion-mac-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = fileURLToPath(new URL('..', import.meta.url));
  for (const name of ['server.mjs', 'dawn-api.mjs', 'mac.mjs', 'catalog.mjs', 'bridge.mjs', 'connection-lease.mjs', 'usage-refresh.mjs', 'static-files.mjs', 'scripts/read-usage.mjs']) {
    const destination = join(root, name);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(join(project, name), destination);
  }
  const launchLog = join(root, 'launches.jsonl');
  const preload = join(root, 'mock-open.mjs');
  await writeFile(preload, `
import childProcess from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const realExecFile = childProcess.execFile;
childProcess.execFile = (file, args, options, done) => {
  if (file !== '/usr/bin/open') return realExecFile(file, args, options, done);
  appendFileSync(process.env.MOCK_LAUNCH_LOG, JSON.stringify({ file, args, options }) + '\\n');
  process.nextTick(() => done(args[1] === 'com.apple.Safari' ? new Error('mock failure') : null));
};
syncBuiltinESMExports();
`);
  const reservation = net.createServer();
  await new Promise((resolve, reject) => { reservation.once('error', reject); reservation.listen(0, '127.0.0.1', resolve); });
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const child = spawn(process.execPath, ['--import', preload, join(root, 'server.mjs')], {
    cwd: root,
    env: { PATH: '/usr/bin:/bin', HOME: root, PORT: String(port), CODEX_BIN: join(root, 'missing-codex'), MOCK_LAUNCH_LOG: launchLog },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (child.exitCode !== null) return;
    child.kill('SIGTERM');
    await new Promise(resolve => { child.once('exit', resolve); setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000).unref(); });
  });
  const actualPort = await new Promise((resolve, reject) => {
    let stdout = '', stderr = '';
    const timer = setTimeout(() => reject(new Error(`Server start timed out: ${stderr}`)), 5000);
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdout.on('data', chunk => {
      stdout += chunk;
      const match = stdout.match(/AION Live: http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) { clearTimeout(timer); resolve(Number(match[1])); }
    });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${stderr}`)); });
  });
  const origin = `http://127.0.0.1:${actualPort}`;
  const request = (path, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: actualPort, path, method, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(Buffer.concat(chunks).toString()) }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
  const launches = async () => {
    try { return (await readFile(launchLog, 'utf8')).trim().split('\n').map(JSON.parse); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  };
  return { request, origin, launches, port: actualPort };
}

test('Mac HTTP endpoints enforce local origin and control headers before launching', async t => {
  const { request, origin, launches, port } = await testServer(t);
  const status = await request('/api/mac/status');
  assert.equal(status.status, 200);
  assert.deepEqual(Object.keys(status.body).sort(), ['cpu', 'memory', 'memoryTotal', 'memoryUsed', 'uptime']);
  assert.equal(status.body.cpu, null);
  assert.ok(status.body.memory >= 0 && status.body.memory <= 100);
  assert.ok(status.body.memoryUsed >= 0 && status.body.memoryUsed <= status.body.memoryTotal);
  assert.equal(status.body.memory, Math.round(status.body.memoryUsed / status.body.memoryTotal * 1000) / 10);
  assert.ok(status.body.uptime >= 0);
  assert.equal(status.headers['cache-control'], 'no-store');

  for (const headers of [
    {},
    { origin },
    { 'x-aion-control': '1' },
    { origin: 'http://evil.example', 'x-aion-control': '1' },
    { origin, 'x-aion-control': '1', 'sec-fetch-site': 'cross-site' },
    { host: `evil.example:${port}`, origin: `http://evil.example:${port}`, 'x-aion-control': '1' },
  ]) {
    const result = await request('/api/mac/open/finder', { method: 'POST', headers });
    assert.equal(result.status, 403);
    assert.match(result.body.error, /출처/);
  }
  const headers = { origin, 'x-aion-control': '1', 'sec-fetch-site': 'same-origin' };
  for (const path of ['/api/mac/open/constructor', '/api/mac/open/finder%2f..', '/api/mac/open/finder;open']) {
    const result = await request(path, { method: 'POST', headers });
    assert.equal(result.status, 404);
    assert.match(result.body.error, /앱/);
  }
  assert.deepEqual(await launches(), []);
  const opened = await request('/api/mac/open/finder', { method: 'POST', headers });
  assert.deepEqual(opened.body, { ok: true });
  assert.equal(opened.status, 200);
  const failed = await request('/api/mac/open/safari', { method: 'POST', headers });
  assert.equal(failed.status, 500);
  assert.deepEqual(failed.body, { error: '앱을 여는 데 실패했습니다.' });
  assert.deepEqual(await launches(), [
    { file: '/usr/bin/open', args: ['-b', 'com.apple.finder'], options: { timeout: 10000 } },
    { file: '/usr/bin/open', args: ['-b', 'com.apple.Safari'], options: { timeout: 10000 } },
  ]);
});
