import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from '../static-files.mjs';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'aion-static-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function put(root, path, content) {
  const target = join(root, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
}

async function start(t, root) {
  const server = http.createServer((req, res) => serveStatic(req, res, new URL(req.url, 'http://localhost'), root));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const { port } = server.address();
  return (path, method = 'GET') => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

test('only intended generated JSON and public entries are served with GET and HEAD', async t => {
  const root = await fixture(t);
  for (const [path, content] of [
    ['index.html', 'dashboard'], ['mini.html', 'mini'], ['style.css', 'body {}'],
    ['app.js', 'export {};'], ['account/usage.json', '{"usage":1}'],
    ['activity/feed.json', '{"events":[]}'], ['activity/current.json', '{"status":"working"}'],
  ]) await put(root, path, content);
  const request = await start(t, root);
  for (const [path, type, content] of [
    ['/', 'text/html', 'dashboard'], ['/index.html', 'text/html', 'dashboard'],
    ['/mini.html', 'text/html', 'mini'], ['/style.css', 'text/css', 'body {}'],
    ['/app.js', 'text/javascript', 'export {};'], ['/account/usage.json', 'application/json', '{"usage":1}'],
    ['/activity/feed.json', 'application/json', '{"events":[]}'], ['/activity/current.json', 'application/json', '{"status":"working"}'],
  ]) {
    const get = await request(path + '?cache=1');
    assert.equal(get.status, 200, path);
    assert.equal(get.headers['content-type'], type, path);
    assert.equal(get.headers['cache-control'], 'no-cache', path);
    assert.equal(get.headers['x-content-type-options'], 'nosniff', path);
    assert.equal(get.headers['permissions-policy'], 'microphone=(self)', path);
    assert.equal(get.body, content, path);
    const head = await request(path, 'HEAD');
    assert.equal(head.status, 200, path);
    assert.equal(head.body, '', path);
    assert.equal(head.headers['content-type'], type, path);
  }
  assert.equal((await request('/', 'POST')).status, 405);
});

test('existing files outside the allowlist, encoded traversal and malformed paths stay private', async t => {
  const root = await fixture(t);
  const forbidden = [
    '.git/config', '.env', 'README.md', 'server.mjs', 'static-files.mjs', 'bridge.mjs',
    'scripts/read-usage.mjs', 'account/usage.tmp', 'account/private.json', 'activity/other.json',
    'node_modules/three/package.json', 'node_modules/three/src/Three.js',
    'node_modules/lucide/package.json', 'native/AudioBridge.swift',
  ];
  for (const path of forbidden) await put(root, path, 'private test content');
  const request = await start(t, root);
  for (const path of forbidden) {
    for (const method of ['GET', 'HEAD']) {
      const response = await request('/' + path, method);
      assert.equal(response.status, 404, `${method} ${path}`);
      assert.notEqual(response.body, 'private test content');
    }
  }
  assert.equal((await request('/..%2foutside.txt')).status, 403);
  assert.equal((await request('/account%2f..%2f.git%2fconfig')).status, 404);
  assert.equal((await request('/%252e%252e%252foutside.txt')).status, 404);
  assert.equal((await request('/%ZZ')).status, 404);
  assert.equal((await request('/app.js')).status, 404);
});

test('allowlisted names cannot use symbolic links to disclose other files', async t => {
  const root = await fixture(t);
  const outside = await fixture(t);
  await put(root, 'private.txt', 'internal private test content');
  await put(outside, 'three/build/three.module.js', 'external private test content');
  await symlink(join(root, 'private.txt'), join(root, 'app.js'));
  await symlink(outside, join(root, 'node_modules'));
  const request = await start(t, root);
  assert.equal((await request('/app.js')).status, 404);
  assert.equal((await request('/node_modules/three/build/three.module.js')).status, 404);
});

function resolveImport(specifier, from, map) {
  if (specifier.startsWith('.') || specifier.startsWith('/')) return new URL(specifier, `http://localhost${from}`).pathname;
  if (map[specifier]) return map[specifier];
  const prefix = Object.keys(map).filter(key => key.endsWith('/') && specifier.startsWith(key)).sort((a, b) => b.length - a.length)[0];
  assert.ok(prefix, `unmapped import ${specifier} in ${from}`);
  return map[prefix] + specifier.slice(prefix.length);
}

test('all dashboard and mini module imports can be served', async t => {
  const request = await start(t, projectRoot);
  const maps = [];
  for (const path of ['/', '/mini.html']) {
    const html = await request(path);
    assert.equal(html.status, 200, path);
    const match = html.body.match(/<script\s+type="importmap">([\s\S]*?)<\/script>/);
    assert.ok(match, `missing import map in ${path}`);
    maps.push(JSON.parse(match[1]).imports);
  }
  assert.deepEqual(maps[0], maps[1]);
  for (const path of ['/style.css', '/assistant.css', '/designs.css', '/launcher.css', '/studio.css', '/node_modules/lucide/dist/umd/lucide.js']) {
    assert.equal((await request(path)).status, 200, path);
  }
  const dawn = await request('/dawn/dawn.webp');
  assert.equal(dawn.status, 200);
  assert.equal(dawn.headers['content-type'], 'image/webp');
  assert.equal((await request('/dawn/')).status, 200);
  const queue = ['/dawn/tab.js', '/assistant.js', '/app.js', '/mini.js'], visited = new Set();
  while (queue.length) {
    const path = queue.shift();
    if (visited.has(path)) continue;
    visited.add(path);
    const response = await request(path);
    assert.equal(response.status, 200, `module ${path}`);
    assert.equal(response.headers['content-type'], 'text/javascript', path);
    const imports = response.body.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?:[^;]*?\s+from\s*)?['"]([^'"]+)['"]/g);
    for (const match of imports) queue.push(resolveImport(match[1], path, maps[0]));
    const dynamic = response.body.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g);
    for (const match of dynamic) queue.push(resolveImport(match[1], path, maps[0]));
  }
  assert.ok(visited.has('/node_modules/three/build/three.core.js'));
  assert.ok(visited.has('/node_modules/three/examples/jsm/shaders/OutputShader.js'));
});
