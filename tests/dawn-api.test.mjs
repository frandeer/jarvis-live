import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDawnApi, dawnExtensionIds, extensionIdFromPath } from '../dawn-api.mjs';

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const extraId = 'c'.repeat(32);

async function makePaths(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aion-dawn-test-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'jarvis-live');
  const local = join(root, 'dawn');
  const dashboard = join(base, 'side-project/tools/chrome-dashboard');
  await Promise.all([mkdir(local, { recursive: true }), mkdir(dashboard, { recursive: true })]);
  return { root, local, dashboard };
}

async function manifest(path) { await writeFile(join(path, 'manifest.json'), '{}'); }

function request(port, path, { method = 'POST', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path, method, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, body,
          json: () => JSON.parse(body.toString('utf8')) });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

async function fixture(t, overrides = {}) {
  const paths = await makePaths(t);
  await Promise.all([manifest(paths.local), manifest(paths.dashboard)]);
  const calls = [];
  const services = {
    macStatus: async () => { calls.push(['status']); return { cpu: 3, memory: 20, memoryUsed: 2, memoryTotal: 10, uptime: 5 }; },
    getCatalog: async () => { calls.push(['apps']); return { apps: [{ id: 'finder', name: 'Finder', bundle: 'com.apple.finder' }], recommended: ['finder'] }; },
    getAppIcon: async id => { calls.push(['icon', id]); return id === 'finder' ? PNG : null; },
    openCatalogApp: async id => { calls.push(['open', id]); return id === 'finder'
      ? { status: 200, body: { ok: true } } : { status: 404, body: { error: '지원하지 않는 앱입니다.' } }; },
    ...overrides,
  };
  let api;
  const server = http.createServer((req, res) => api(req, res, new URL(req.url, 'http://localhost')));
  api = createDawnApi({ root: paths.root, getPort: () => server.address().port, extraIds: extraId, ...services });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  return {
    ...paths, calls, port,
    origin: `http://127.0.0.1:${port}`,
    localExtension: `chrome-extension://${extensionIdFromPath(paths.local)}`,
    dashboardExtension: `chrome-extension://${extensionIdFromPath(paths.dashboard)}`,
    extraExtension: `chrome-extension://${extraId}`,
    request: (path, options) => request(port, path, options),
  };
}

test('Only the two installed paths and explicitly valid extension IDs are allowed', async t => {
  const { root, local, dashboard } = await makePaths(t);
  assert.equal(extensionIdFromPath('/tmp/aion-test/dawn'), 'pjfgfdebdjdkbnhabklloljoigegflag');
  assert.throws(() => extensionIdFromPath('relative/path'), TypeError);
  assert.deepEqual([...dawnExtensionIds({ root })], []);
  await manifest(local);
  assert.deepEqual([...dawnExtensionIds({ root })], [extensionIdFromPath(local)]);
  await manifest(dashboard);
  const ids = dawnExtensionIds({ root, extraIds: ` ${extraId},${extraId},${'A'.repeat(32)},${'q'.repeat(32)},${'d'.repeat(31)},chrome-extension://${'e'.repeat(32)}` });
  assert.deepEqual([...ids], [extensionIdFromPath(local), extensionIdFromPath(dashboard), extraId]);
});

test('Dawn requests require a single exact loopback Host, exact allowed Origin and control header', async t => {
  const f = await fixture(t);
  const good = { origin: f.localExtension, 'x-aion-control': '1' };
  for (const origin of [f.localExtension, f.dashboardExtension, f.extraExtension]) {
    const result = await f.request('/api/dawn/status', { headers: { ...good, origin, 'sec-fetch-site': 'cross-site' } });
    assert.equal(result.status, 200);
    assert.equal(result.headers['access-control-allow-origin'], origin);
    assert.equal(result.headers.vary, 'Origin');
  }
  const same = await f.request('/api/dawn/status', { headers: { origin: f.origin, 'x-aion-control': '1', 'sec-fetch-site': 'same-origin' } });
  assert.equal(same.status, 200);
  assert.equal(same.headers['access-control-allow-origin'], undefined);
  const localhost = await f.request('/api/dawn/status', { headers: { host: `localhost:${f.port}`, origin: `http://localhost:${f.port}`, 'x-aion-control': '1' } });
  assert.equal(localhost.status, 200);
  const beforeRejected = f.calls.length;
  for (const headers of [
    {}, { origin: f.localExtension }, { 'x-aion-control': '1' },
    { ...good, 'x-aion-control': '01' }, { ...good, 'x-aion-control': '1, 1' },
    { ...good, origin: 'null' }, { ...good, origin: 'https://example.com' },
    { ...good, origin: `chrome-extension://${'d'.repeat(32)}` },
    { ...good, origin: `${f.localExtension}/` }, { ...good, origin: `${f.localExtension}.example` },
    { ...good, origin: `http://localhost:${f.port}` },
    { ...good, origin: f.origin, 'sec-fetch-site': 'cross-site' },
    { ...good, host: `example.com:${f.port}` }, { ...good, host: `127.0.0.1:${f.port + 1}` },
  ]) {
    const result = await f.request('/api/dawn/status', { headers });
    assert.equal(result.status, 403, JSON.stringify(headers));
    if (!Object.hasOwn(headers, 'origin') || headers.origin !== f.localExtension || Object.hasOwn(headers, 'host')) {
      assert.equal(result.headers['access-control-allow-origin'], undefined);
    }
  }
  const duplicateHost = await new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port: f.port });
    let response = '';
    socket.on('connect', () => socket.write(`POST /api/dawn/status HTTP/1.1\r\nHost: 127.0.0.1:${f.port}\r\nHost: example.com:${f.port}\r\nOrigin: ${f.localExtension}\r\nX-Aion-Control: 1\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`));
    socket.on('data', chunk => { response += chunk; });
    socket.on('end', () => resolve(response));
    socket.on('error', reject);
  });
  assert.match(duplicateHost, /^HTTP\/1\.1 403 /u);
  assert.equal(f.calls.length, beforeRejected);
  for (const method of ['GET', 'OPTIONS', 'DELETE']) {
    const result = await f.request('/api/dawn/status', { method, headers: good });
    assert.equal(result.status, 405);
    assert.equal(result.headers.allow, 'POST');
  }
  assert.equal(f.calls.length, beforeRejected);
});

test('Only the four Dawn operations run, with catalog IDs and unchanged public results', async t => {
  const f = await fixture(t);
  const headers = { origin: f.extraExtension, 'x-aion-control': '1' };
  const status = await f.request('/api/dawn/status', { headers });
  assert.deepEqual(status.json(), { cpu: 3, memory: 20, memoryUsed: 2, memoryTotal: 10, uptime: 5 });
  assert.equal(status.headers['cache-control'], 'no-store');
  assert.deepEqual((await f.request('/api/dawn/apps', { headers })).json(), {
    apps: [{ id: 'finder', name: 'Finder', bundle: 'com.apple.finder' }], recommended: ['finder'],
  });
  const icon = await f.request('/api/dawn/icon/finder', { headers });
  assert.equal(icon.headers['content-type'], 'image/png');
  assert.deepEqual(icon.body, PNG);
  assert.deepEqual((await f.request('/api/dawn/open/finder', { headers })).json(), { ok: true });
  assert.equal((await f.request(`/api/dawn/open/app-${'a'.repeat(20)}`, { headers })).status, 404);
  assert.equal((await f.request('/api/dawn/icon/music', { headers })).status, 404);
  const beforeRejected = f.calls.length;
  for (const path of [
    '/api/dawn/other', '/api/dawn/open/', '/api/dawn/icon/constructor', '/api/dawn/open/Finder',
    '/api/dawn/open/finder%2fother', '/api/dawn/open/finder;open', `/api/dawn/open/app-${'a'.repeat(21)}`,
    '/api/dawn/open/com.apple.finder', '/api/dawn/icon/%2FApplications%2FExample.app',
  ]) {
    assert.equal((await f.request(path, { headers })).status, 404, path);
  }
  assert.equal(f.calls.length, beforeRejected);
});

test('Backend failures return helpful errors without private diagnostics', async t => {
  const fail = async () => { throw new Error('private diagnostic'); };
  const f = await fixture(t, { macStatus: fail, getCatalog: fail, getAppIcon: fail, openCatalogApp: fail });
  const headers = { origin: f.localExtension, 'x-aion-control': '1' };
  for (const path of ['/api/dawn/status', '/api/dawn/apps', '/api/dawn/icon/finder', '/api/dawn/open/finder']) {
    const result = await f.request(path, { headers });
    assert.equal(result.status, 503);
    assert.ok(result.json().error);
    assert.doesNotMatch(result.body.toString(), /private diagnostic/u);
    assert.equal(result.headers['cache-control'], 'no-store');
  }
});

test('Removing an installed manifest revokes its path-derived origin while the server runs', async t => {
  const f = await fixture(t);
  const headers = { origin: f.localExtension, 'x-aion-control': '1' };
  assert.equal((await f.request('/api/dawn/status', { headers })).status, 200);
  await rm(join(f.local, 'manifest.json'));
  assert.equal((await f.request('/api/dawn/status', { headers })).status, 403);
  assert.equal((await f.request('/api/dawn/status', { headers: { ...headers, origin: f.dashboardExtension } })).status, 200);
  await manifest(f.local);
  assert.equal((await f.request('/api/dawn/status', { headers })).status, 200);
});

test('The real server does not grant extension access to its existing APIs', async t => {
  const { root, local } = await makePaths(t);
  await manifest(local);
  const project = fileURLToPath(new URL('..', import.meta.url));
  for (const name of ['server.mjs', 'dawn-api.mjs', 'mac.mjs', 'catalog.mjs', 'bridge.mjs', 'connection-lease.mjs', 'usage-refresh.mjs', 'static-files.mjs', 'scripts/read-usage.mjs']) {
    const destination = join(root, name);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(join(project, name), destination);
  }
  const reservation = net.createServer();
  await new Promise((resolve, reject) => { reservation.once('error', reject); reservation.listen(0, '127.0.0.1', resolve); });
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const child = spawn(process.execPath, [join(root, 'server.mjs')], {
    cwd: root, env: { PATH: '/usr/bin:/bin', HOME: root, PORT: String(port), CODEX_BIN: join(root, 'missing-codex') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (child.exitCode !== null) return;
    child.kill('SIGTERM');
    await new Promise(resolve => { child.once('exit', resolve); setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000).unref(); });
  });
  await new Promise((resolve, reject) => {
    let stderr = '', stdout = '';
    const timeout = setTimeout(() => reject(new Error(`Server start timed out: ${stderr}`)), 5000);
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdout.on('data', chunk => {
      stdout += chunk;
      if (stdout.includes(`AION Live: http://127.0.0.1:${port}`)) { clearTimeout(timeout); resolve(); }
    });
    child.once('exit', code => { clearTimeout(timeout); reject(new Error(`Server exited ${code}: ${stderr}`)); });
  });
  const origin = `chrome-extension://${extensionIdFromPath(local)}`;
  const headers = { origin, 'x-aion-control': '1' };
  assert.equal((await request(port, '/api/dawn/open/constructor', { headers })).status, 404);
  for (const path of ['/api/mac/status', '/api/mac/apps', '/api/mac/open/finder', '/api/bridge/start', '/api/mini/open']) {
    const result = await request(port, path, { headers });
    assert.equal(result.status, 403, path);
    assert.equal(result.headers['access-control-allow-origin'], undefined);
  }
});
