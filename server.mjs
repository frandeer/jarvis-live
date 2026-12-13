import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AudioBridge } from './bridge.mjs';
import { ConnectionLease } from './connection-lease.mjs';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { startUsageRefresh } from './usage-refresh.mjs';
import { serveStatic } from './static-files.mjs';
import { getCatalog, openCatalogApp, getAppIcon } from './catalog.mjs';
import { createMacStatus, openMacApp } from './mac.mjs';
import { createDawnApi } from './dawn-api.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const bridge = new AudioBridge(resolve(root, 'native-build/AION Audio Bridge.app/Contents/MacOS/AIONAudioBridge'));
const clients = new Set();
const lease = new ConnectionLease(() => bridge.stop());
const macStatus = createMacStatus();
const dawnApi = createDawnApi({ root, getPort: () => port, macStatus, getCatalog, getAppIcon, openCatalogApp, extraIds: process.env.JARVIS_DAWN_EXTENSION_IDS });
let miniProcess = null;
let lastUsageViewAt = Date.now();
const stopUsageRefresh = startUsageRefresh(root, () => Date.now() - lastUsageViewAt < 120000);
const broadcast = event => {
  for (const client of clients) {
    if (client.writableLength > 100000) client.destroy();
    else client.write(`data: ${JSON.stringify(event)}\n\n`);
  }
};
bridge.on('event', broadcast);
const heartbeat = setInterval(() => broadcast({ type: 'heartbeat', at: Date.now() }), 1500);
heartbeat.unref();
function localRequest(req) {
  const host = req.headers.host;
  if (![ `127.0.0.1:${port}`, `localhost:${port}` ].includes(host)) return false;
  if (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) return false;
  return !req.headers.origin || req.headers.origin === `http://${host}`;
}
function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/dawn/')) { await dawnApi(req, res, url); return; }
    if (!localRequest(req)) {
      if (url.pathname.startsWith('/api/mac/')) json(res, 403, { error: '로컬 출처에서만 사용할 수 있습니다.' });
      else res.writeHead(403).end('Local origin required');
      return;
    }
    if (url.pathname === '/account/usage.json') lastUsageViewAt = Date.now();
    if (url.pathname.startsWith('/api/mac/')) {
      if (url.pathname === '/api/mac/status' && req.method === 'GET') {
        try { json(res, 200, await macStatus()); }
        catch { json(res, 500, { error: 'Mac 상태를 조회할 수 없습니다.' }); }
        return;
      }
      if (url.pathname === '/api/mac/apps' && req.method === 'GET') {
        if (req.headers['x-aion-control'] !== '1') { json(res, 403, { error: '대시보드에서만 조회할 수 있습니다.' }); return; }
        try { json(res, 200, await getCatalog()); }
        catch { json(res, 503, { error: '설치 앱 목록을 불러오지 못했습니다.' }); }
        return;
      }
      if (url.pathname.startsWith('/api/mac/icon/') && req.method === 'GET') {
        const image = await getAppIcon(url.pathname.slice('/api/mac/icon/'.length));
        if (!image) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' });
        res.end(image);
        return;
      }
      if (url.pathname.startsWith('/api/mac/open/') && req.method === 'POST') {
        if (req.headers['x-aion-control'] !== '1' || !req.headers.origin) { json(res, 403, { error: '같은 출처의 제어 요청이 필요합니다.' }); return; }
        const id = url.pathname.slice('/api/mac/open/'.length);
        const result = await (id.startsWith('app-') ? openCatalogApp(id) : openMacApp(id));
        json(res, result.status, result.body);
        return;
      }
      json(res, 404, { error: '요청한 기능을 찾을 수 없습니다.' });
      return;
    }
    if (url.pathname === '/api/bridge/events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'Connection': 'keep-alive' });
      res.write(`data: ${JSON.stringify(bridge.status())}\n\n`);
      clients.add(res);
      const detach = lease.attach();
      res.on('close', () => {
        clients.delete(res);
        detach();
      });
      return;
    }
    if (url.pathname === '/api/bridge/status' && req.method === 'GET') { json(res, 200, bridge.status()); return; }
    if (url.pathname === '/api/mini/open' && req.method === 'POST') {
      if (req.headers['x-aion-control'] !== '1' || !req.headers.origin) { json(res, 403, { error: 'Same-origin control required' }); return; }
      if (miniProcess) { json(res, 200, { ok: true, alreadyOpen: true }); return; }
      const status = bridge.status();
      if (status.phase !== 'connected' || !status.captureId) { json(res, 409, { error: '앱 오디오를 먼저 연결한 뒤 미니 창을 열어 주세요.' }); return; }
      const executable = resolve(root, 'native-build/AION Mini.app/Contents/MacOS/AIONMini');
      if (!existsSync(executable)) { json(res, 409, { error: '미니 창 프로그램을 먼저 빌드해야 합니다.' }); return; }
      const child = spawn(executable, [`http://127.0.0.1:${port}/mini.html?capture=${encodeURIComponent(status.captureId)}`], { stdio: ['pipe', 'ignore', 'pipe'], env: { ...process.env, AION_MANAGED: '1' } });
      miniProcess = child;
      child.stdin.on('error', () => {});
      child.stderr.on('data', () => {});
      child.once('spawn', () => json(res, 200, { ok: true }));
      child.once('error', () => { if (!res.headersSent) json(res, 500, { error: '미니 창 실행에 실패했습니다.' }); });
      child.on('close', () => { if (miniProcess === child) miniProcess = null; });
      return;
    }
    if (['/api/bridge/start', '/api/bridge/stop'].includes(url.pathname) && req.method === 'POST') {
      if (req.headers['x-aion-control'] !== '1' || !req.headers.origin) { json(res, 403, { error: 'Same-origin control required' }); return; }
      if (url.pathname.endsWith('/start')) {
        if (!clients.size) { json(res, 409, { error: '연결 화면을 새로고침한 뒤 다시 시도해 주세요.' }); return; }
        try { json(res, 200, bridge.start()); } catch (error) { json(res, 409, { error: error.message }); }
      } else { lease.cancel(); bridge.stop(); json(res, 200, bridge.status()); }
      return;
    }
    if (url.pathname.startsWith('/api/')) { json(res, 404, { error: 'Unknown endpoint' }); return; }
    await serveStatic(req, res, url, root);
  } catch { res.writeHead(404).end('Not found'); }
});
let port = Number(process.env.PORT || 4317);
server.on('error', error => {
  if (error.code === 'EADDRINUSE' && port < 4340) server.listen(++port, '127.0.0.1');
  else throw error;
});
server.listen(port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${port}`;
  console.log(`AION Live: ${url}`);
  if (process.env.AION_OPEN_BROWSER === '1' && process.platform === 'darwin') {
    const opener = spawn('open', [url], { stdio: 'ignore' });
    opener.on('error', () => {});
  }
});
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
  stopUsageRefresh();
  lease.cancel();
  miniProcess?.stdin.end('stop\n');
  bridge.stop();
  for (const client of clients) client.end();
  server.close();
  setTimeout(() => process.exit(0), 1800).unref();
});
