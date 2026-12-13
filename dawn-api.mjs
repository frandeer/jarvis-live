import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

const APP_ID = /^(?:finder|safari|notes|calendar|calculator|music|app-[0-9a-f]{20})$/u;
const EXTENSION_ID = /^[a-p]{32}$/u;

// Chrome derives an unpacked extension ID from the SHA-256 of its absolute path.
export function extensionIdFromPath(path) {
  if (!isAbsolute(path)) throw new TypeError('An absolute extension path is required');
  const digest = createHash('sha256').update(path).digest().subarray(0, 16);
  return Array.from(digest, byte =>
    String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15))).join('');
}

function manifestExists(path) {
  try { return statSync(join(path, 'manifest.json')).isFile(); }
  catch { return false; }
}

export function dawnExtensionIds({ root, extraIds = '', hasManifest = manifestExists }) {
  if (!isAbsolute(root)) throw new TypeError('An absolute repository path is required');
  const paths = [resolve(root, 'dawn'), resolve(root, '../side-project/tools/chrome-dashboard')];
  const ids = new Set(paths.filter(hasManifest).map(extensionIdFromPath));
  for (const id of String(extraIds).split(',').map(value => value.trim())) {
    if (EXTENSION_ID.test(id)) ids.add(id);
  }
  return ids;
}

function json(res, status, value) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(value));
}

// This handler is only mounted at /api/dawn/; no other local APIs accept
// extension origins. A listed extension can only use these four operations.
export function createDawnApi({ root, getPort, macStatus, getCatalog, getAppIcon, openCatalogApp, extraIds = '' }) {
  return async function dawnApi(req, res, url) {
    const host = req.headers.host;
    const origin = req.headers.origin;
    const port = getPort();
    const hosts = req.rawHeaders.filter((_, index) => index % 2 === 0 && req.rawHeaders[index].toLowerCase() === 'host');
    const localHost = hosts.length === 1 && (host === `127.0.0.1:${port}` || host === `localhost:${port}`);
    const extensionId = typeof origin === 'string' ? /^chrome-extension:\/\/([a-p]{32})$/u.exec(origin)?.[1] : undefined;
    // Recheck manifests so installing or removing an unpacked extension while
    // the server is running immediately updates the two path-based entries.
    const extensionOrigin = localHost && extensionId && dawnExtensionIds({ root, extraIds }).has(extensionId);
    const sameOrigin = localHost && origin === `http://${host}`
      && (!req.headers['sec-fetch-site'] || ['same-origin', 'none'].includes(req.headers['sec-fetch-site']));
    if (!localHost || (!sameOrigin && !extensionOrigin)) {
      json(res, 403, { error: '허용된 로컬 또는 Dawn 출처가 필요합니다.' });
      return;
    }
    // Extension host permissions normally bypass CORS; this still makes the
    // response readable when Chrome performs a CORS check. Never use a wildcard.
    if (extensionOrigin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    if (req.headers['x-aion-control'] !== '1') {
      json(res, 403, { error: 'Dawn 위젯의 제어 요청이 필요합니다.' });
      return;
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      json(res, 405, { error: '지원하지 않는 요청 방식입니다.' });
      return;
    }
    if (url.pathname === '/api/dawn/status') {
      try { json(res, 200, await macStatus()); }
      catch { json(res, 503, { error: 'Mac 상태를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' }); }
      return;
    }
    if (url.pathname === '/api/dawn/apps') {
      try { json(res, 200, await getCatalog()); }
      catch { json(res, 503, { error: '설치 앱 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' }); }
      return;
    }
    const iconPrefix = '/api/dawn/icon/';
    const openPrefix = '/api/dawn/open/';
    const isIcon = url.pathname.startsWith(iconPrefix);
    const isOpen = url.pathname.startsWith(openPrefix);
    if (!isIcon && !isOpen) {
      json(res, 404, { error: '요청한 기능을 찾을 수 없습니다.' });
      return;
    }
    const id = url.pathname.slice((isIcon ? iconPrefix : openPrefix).length);
    if (!APP_ID.test(id)) {
      json(res, 404, { error: '지원하지 않는 앱입니다.' });
      return;
    }
    if (isIcon) {
      try {
        const image = await getAppIcon(id);
        if (!image) { json(res, 404, { error: '앱 아이콘을 찾을 수 없습니다.' }); return; }
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        res.end(image);
      } catch { json(res, 503, { error: '앱 아이콘을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' }); }
      return;
    }
    try {
      const result = await openCatalogApp(id);
      json(res, result.status, result.body);
    } catch { json(res, 503, { error: '앱을 여는 데 실패했습니다. 잠시 후 다시 시도해 주세요.' }); }
  };
}
