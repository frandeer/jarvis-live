import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, sep } from 'node:path';

const LEGACY_IDS = new Map([
  ['com.apple.finder', 'finder'], ['com.apple.safari', 'safari'],
  ['com.apple.notes', 'notes'], ['com.apple.ical', 'calendar'],
  ['com.apple.calculator', 'calculator'], ['com.apple.music', 'music'],
]);
const FINDER_PATH = '/System/Library/CoreServices/Finder.app';
// macOS mounts Safari outside /Applications on recent releases.
const SAFARI_PATH = '/Applications/Safari.app';
const SAFARI_SYSTEM_PATH = '/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app';
const CACHE_MS = 120_000;
const MAX_APPS = 2000;
const MAX_ICONS = 64;
const APP_ID = /^(?:finder|safari|notes|calendar|calculator|music|app-[0-9a-f]{20})$/u;

// Fixed JXA programs only inspect local metadata and icons. Paths arrive as
// separate process arguments after canonicalization; they are never source code.
const METADATA_SCRIPT = String.raw`
ObjC.import('Foundation');
function read(value) {
  if (!value || value.isNil()) return null;
  return ObjC.unwrap(value);
}
function run(paths) {
  return JSON.stringify(paths.map(path => {
    try {
      const bundle = $.NSBundle.bundleWithPath(path);
      if (!bundle || bundle.isNil()) return null;
      const info = bundle.infoDictionary;
      if (!info || info.isNil()) return null;
      const item = $.NSMetadataItem.alloc.initWithURL($.NSURL.fileURLWithPath(path));
      const date = item && !item.isNil() ? item.valueForAttribute('kMDItemLastUsedDate') : null;
      return {
        bundle: read(bundle.bundleIdentifier),
        name: (item && !item.isNil() ? read(item.valueForAttribute('kMDItemDisplayName')) : null)
          || read(info.objectForKey('CFBundleDisplayName')) || read(info.objectForKey('CFBundleName')),
        useCount: item && !item.isNil() ? read(item.valueForAttribute('kMDItemUseCount')) : null,
        lastUsed: date && !date.isNil() ? Number(date.timeIntervalSince1970) * 1000 : null,
        uiElement: read(info.objectForKey('LSUIElement')),
        backgroundOnly: read(info.objectForKey('LSBackgroundOnly')),
        packageType: read(info.objectForKey('CFBundlePackageType')),
      };
    } catch (_) { return null; }
  }));
}`;

const ICON_SCRIPT = String.raw`
ObjC.import('Foundation');
ObjC.import('AppKit');
function run(args) {
  const icon = $.NSWorkspace.sharedWorkspace.iconForFile(args[0]);
  if (!icon || icon.isNil()) return '';
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, 96, 96, 8, 4, true, false, $.NSCalibratedRGBColorSpace, 0, 0);
  $.NSGraphicsContext.saveGraphicsState;
  try {
    $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
    icon.drawInRect($.NSMakeRect(0, 0, 96, 96));
  } finally { $.NSGraphicsContext.restoreGraphicsState; }
  const png = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
  return png && !png.isNil() ? ObjC.unwrap(png.base64EncodedStringWithOptions(0)) : '';
}`;

function inside(root, candidate) {
  const suffix = relative(root, candidate);
  return Boolean(suffix) && suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix);
}

function userFacingAppPath(path) {
  const parts = path.split(sep).filter(Boolean);
  return /\.app$/iu.test(parts.at(-1) || '') && !parts.slice(0, -1).some(part => /\.app$/iu.test(part));
}

function flagged(value) {
  return value === true || value === 1 || /^(?:true|yes|1)$/iu.test(String(value));
}

function filtered(name, bundle) {
  return /(?:^|[\s._-])(?:uninstall(?:er)?|updat(?:e|er)|install(?:er)?|helper|daemon|agent|service|crashpad|shim)(?:$|[\s._-])/iu.test(`${name} ${bundle}`)
    || /(?:uninstall|updater|helper|daemon|crashpad|loginitem|pluginservice|backgroundagent|backgroundservice)/iu.test(bundle);
}

function appId(bundle) {
  const key = bundle.toLowerCase();
  return LEGACY_IDS.get(key) || `app-${createHash('sha256').update(key).digest('hex').slice(0, 20)}`;
}

function publicCatalog(snapshot) {
  return {
    apps: snapshot.apps.map(({ id, name, bundle }) => ({ id, name, bundle })),
    recommended: [...snapshot.recommended],
  };
}

function score(app, at) {
  const count = Math.max(0, Math.min(Number(app.useCount) || 0, 1_000_000_000));
  const lastUsed = Number(app.lastUsed);
  const age = lastUsed > 0 && lastUsed <= at + 86_400_000 ? Math.max(0, at - lastUsed) / 86_400_000 : Infinity;
  return Math.log1p(count) + 4 * Math.exp(-age / 14);
}

function png96(buffer) {
  return buffer.length >= 24 && buffer.length <= 1_000_000
    && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    && buffer.toString('ascii', 12, 16) === 'IHDR'
    && buffer.readUInt32BE(16) > 0 && buffer.readUInt32BE(16) <= 96
    && buffer.readUInt32BE(20) > 0 && buffer.readUInt32BE(20) <= 96;
}

export function createCatalog({
  execute = execFile,
  resolvePath = realpath,
  roots = ['/Applications', '/System/Applications', join(homedir(), 'Applications')],
  finderPath = FINDER_PATH,
  now = Date.now,
  cacheMs = CACHE_MS,
} = {}) {
  let snapshot = null, pending = null;
  const icons = new Map(), iconPending = new Map();

  function run(file, args, options) {
    return new Promise((resolve, reject) => {
      try {
        execute(file, args, options, (error, stdout) => error ? reject(error) : resolve(String(stdout)));
      } catch (error) { reject(error); }
    });
  }

  async function discover() {
    const rootPaths = (await Promise.all(roots.map(root => resolvePath(root).catch(() => null)))).filter(Boolean);
    const finder = await resolvePath(finderPath).catch(() => null);
    if (!rootPaths.length && !finder) return { apps: [], byId: new Map(), recommended: [], at: now() };
    const output = rootPaths.length ? await run('/usr/bin/mdfind', [
      '-0', ...rootPaths.flatMap(root => ['-onlyin', root]), 'kMDItemContentType == "com.apple.application-bundle"',
    ], { encoding: 'utf8', timeout: 8000, maxBuffer: 8_000_000 }) : '';
    const rawPaths = [...new Set(output.split('\0').filter(path => path && path !== finder))].slice(0, finder ? MAX_APPS - 1 : MAX_APPS);
    if (finder) rawPaths.push(finder);
    const canonical = await Promise.all(rawPaths.map(async path => {
      if (Buffer.byteLength(path) > 1024 || !isAbsolute(path) || !userFacingAppPath(path)) return null;
      const resolved = await resolvePath(path).catch(() => null);
      if (!resolved || Buffer.byteLength(resolved) > 1024 || !userFacingAppPath(resolved)) return null;
      if (path === SAFARI_PATH && resolved === SAFARI_SYSTEM_PATH) return resolved;
      return resolved === finder || rootPaths.some(root => inside(root, resolved)) ? resolved : null;
    }));
    const paths = [...new Set(canonical.filter(Boolean))];
    if (!paths.length) return { apps: [], byId: new Map(), recommended: [], at: now() };
    const records = [];
    // Keep the process argument list bounded even on Macs with many apps.
    for (let offset = 0; offset < paths.length; offset += 100) {
      const batch = paths.slice(offset, offset + 100);
      const json = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', METADATA_SCRIPT, '--', ...batch], {
        encoding: 'utf8', timeout: 15000, maxBuffer: 1_000_000,
      });
      const result = JSON.parse(json);
      if (!Array.isArray(result) || result.length !== batch.length) throw new Error('Invalid app metadata');
      records.push(...result);
    }
    const byId = new Map();
    for (const [index, record] of records.entries()) {
      if (!record || flagged(record.uiElement) || flagged(record.backgroundOnly)) continue;
      const isFinder = paths[index] === finder && record.bundle === 'com.apple.finder';
      if (record.packageType && record.packageType !== 'APPL' && !(isFinder && record.packageType === 'FNDR')) continue;
      const bundle = typeof record.bundle === 'string' ? record.bundle.trim() : '';
      const name = (typeof record.name === 'string' && record.name.trim() ? record.name : basename(paths[index]).replace(/\.app$/iu, ''))
        .normalize('NFC').replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim();
      if (!/^[a-z0-9][a-z0-9._-]{0,254}$/iu.test(bundle) || !name || name.length > 160 || filtered(name, bundle)) continue;
      const id = appId(bundle);
      const app = { id, name, bundle, path: paths[index], useCount: record.useCount, lastUsed: record.lastUsed };
      const existing = byId.get(id);
      if (!existing || score(app, now()) > score(existing, now())) byId.set(id, app);
    }
    const at = now();
    const apps = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id));
    const ranked = [...apps].sort((a, b) => score(b, at) - score(a, at) || a.name.localeCompare(b.name));
    const recommended = ranked.slice(0, 6).map(app => app.id);
    return { apps, byId, recommended, at };
  }

  async function refresh() {
    const at = now();
    if (snapshot && at >= snapshot.at && at - snapshot.at < cacheMs) return snapshot;
    if (!pending) {
      pending = discover().then(next => {
        for (const [id, icon] of icons) {
          if (next.byId.get(id)?.path !== icon.path) icons.delete(id);
        }
        snapshot = next;
        return next;
      }).catch(() => snapshot || { apps: [], byId: new Map(), recommended: [], at: now() })
        .finally(() => { pending = null; });
    }
    return pending;
  }

  async function getCatalog() { return publicCatalog(await refresh()); }

  async function openCatalogApp(id) {
    if (typeof id !== 'string' || !APP_ID.test(id)) {
      return { status: 404, body: { error: '지원하지 않는 앱입니다.' } };
    }
    const app = (await refresh()).byId.get(id);
    if (!app) return { status: 404, body: { error: '지원하지 않는 앱입니다.' } };
    return new Promise(resolve => {
      const done = error => resolve(error
        ? { status: 500, body: { error: '앱을 여는 데 실패했습니다.' } }
        : { status: 200, body: { ok: true } });
      try { execute('/usr/bin/open', ['-b', app.bundle], { timeout: 10000 }, done); }
      catch (error) { done(error); }
    });
  }

  async function getAppIcon(id) {
    if (typeof id !== 'string' || !APP_ID.test(id)) return null;
    const app = (await refresh()).byId.get(id);
    if (!app) return null;
    const cached = icons.get(id);
    if (cached && cached.path === app.path && now() >= cached.at && now() - cached.at < (cached.png ? 600_000 : 10_000)) {
      icons.delete(id);
      icons.set(id, cached);
      return cached.png ? Buffer.from(cached.png) : null;
    }
    const pendingKey = `${id}\0${app.path}`;
    if (!iconPending.has(pendingKey)) {
      const job = run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', ICON_SCRIPT, '--', app.path], {
        encoding: 'utf8', timeout: 10000, maxBuffer: 1_500_000,
      }).then(output => {
        const text = output.trim();
        if (!/^[a-z0-9+/]+={0,2}$/iu.test(text)) return null;
        const png = Buffer.from(text, 'base64');
        return png96(png) ? png : null;
      }).catch(() => null).then(png => {
        if (snapshot?.byId.get(id)?.path === app.path) {
          icons.set(id, { path: app.path, png, at: now() });
          if (icons.size > MAX_ICONS) icons.delete(icons.keys().next().value);
        }
        return png;
      }).finally(() => iconPending.delete(pendingKey));
      iconPending.set(pendingKey, job);
    }
    const png = await iconPending.get(pendingKey);
    return png ? Buffer.from(png) : null;
  }

  return { getCatalog, openCatalogApp, getAppIcon };
}

const catalog = createCatalog();
export const getCatalog = catalog.getCatalog;
export const openCatalogApp = catalog.openCatalogApp;
export const getAppIcon = catalog.getAppIcon;
