import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../catalog.mjs';

const DAY = 86_400_000;
const START = Date.UTC(2026, 11, 13);
const FINDER = '/System/Library/CoreServices/Finder.app';
const path = name => `/Applications/${name}.app`;
const row = (name, bundle, count = 0, lastUsed = null, extra = {}) => ({
  name, bundle, useCount: count, lastUsed, packageType: 'APPL', ...extra,
});

function png(width = 96, height = 96) {
  const buffer = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buffer);
  buffer.write('IHDR', 12, 'ascii');
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

function fixture(safariPath = path('Safari')) {
  let time = START, failDiscovery = false, icon = png(), launchError = null;
  const calls = [];
  const records = new Map([
    [FINDER, row('Finder', 'com.apple.finder', 10, START - DAY, { packageType: 'FNDR' })],
    [path('Safari'), row('Safari', 'com.apple.Safari', 36, START)],
    [path('Ghostty'), row('Ghostty', 'com.mitchellh.ghostty', 7000, START)],
    [path('ego lite'), row('ego lite', 'com.citrolabs.ego.lite', 2500, START - DAY)],
    [path('Chrome'), row('Chrome', 'com.google.Chrome', 5000, START)],
    [path('Notes'), row('Notes', 'com.apple.Notes', 800, START - DAY)],
    [path('Music'), row('Music', 'com.apple.Music', 700, START - DAY)],
    [path('Calculator'), row('Calculator', 'com.apple.calculator', 600, START - 2 * DAY)],
    [path('Idle'), row('Idle', 'org.example.idle')],
    [path('Background'), row('Background', 'org.example.background', 10000, START, { backgroundOnly: true })],
    [path('Menu Agent'), row('Menu Agent', 'org.example.menu', 10000, START, { uiElement: 1 })],
    [path('Clean Uninstaller'), row('Clean Uninstaller', 'org.example.clean', 10000, START)],
    [path('Update'), row('Update', 'org.example.updater', 10000, START)],
    [path('Invalid'), row('Invalid', '-bad-option', 10000, START)],
    ['/Applications/Host.app/Contents/Applications/Hidden.app', row('Hidden', 'org.example.hidden', 10000, START)],
    ['/outside/Other.app', row('Other', 'org.example.outside', 10000, START)],
    [path('Escape'), row('Escape', 'org.example.escape', 10000, START)],
  ]);
  const execute = (file, args, options, done) => {
    calls.push({ file, args, options });
    queueMicrotask(() => {
      if (file === '/usr/bin/mdfind') return failDiscovery ? done(new Error('private diagnostic')) : done(null, `${[...records.keys()].join('\0')}\0`);
      if (file === '/usr/bin/open') return done(launchError);
      if (file === '/usr/bin/osascript' && args[3].includes('NSMetadataItem')) {
        return done(null, JSON.stringify(args.slice(5).map(key => records.get(key === safariPath ? path('Safari') : key) || null)));
      }
      if (file === '/usr/bin/osascript' && args[3].includes('NSWorkspace')) return done(null, icon.toString('base64'));
      done(new Error('unexpected command'));
    });
  };
  const resolvePath = async value => {
    if (value === path('Safari')) return safariPath;
    return value === path('Escape') ? '/outside/Escape.app' : value;
  };
  const catalog = createCatalog({
    execute, resolvePath, roots: ['/Applications', '/System/Applications', '/Users/test/Applications'],
    finderPath: FINDER, now: () => time, cacheMs: 1000,
  });
  return {
    ...catalog, records, calls,
    setTime: value => { time = value; },
    setFailure: value => { failDiscovery = value; },
    setIcon: value => { icon = value; },
    setLaunchError: value => { launchError = value; },
  };
}

test('Catalog exposes only foreground apps under trusted roots with stable IDs and useful recommendations', async () => {
  const service = fixture();
  const catalog = await service.getCatalog();
  const names = catalog.apps.map(app => app.name);
  assert.ok(names.includes('ego lite'));
  assert.ok(names.includes('Ghostty'));
  assert.ok(names.includes('Finder'));
  for (const excluded of ['Background', 'Menu Agent', 'Clean Uninstaller', 'Update', 'Invalid', 'Hidden', 'Other', 'Escape']) {
    assert.ok(!names.includes(excluded), excluded);
  }
  const byName = name => catalog.apps.find(app => app.name === name);
  assert.equal(byName('Finder').id, 'finder');
  assert.equal(byName('Safari').id, 'safari');
  assert.equal(byName('Notes').id, 'notes');
  assert.equal(byName('Calculator').id, 'calculator');
  assert.equal(byName('Music').id, 'music');
  assert.match(byName('Ghostty').id, /^app-[a-f0-9]{20}$/u);
  assert.deepEqual(Object.keys(byName('ego lite')).sort(), ['bundle', 'id', 'name']);
  assert.equal(catalog.recommended.length, 6);
  assert.ok(catalog.recommended.includes(byName('ego lite').id));
  assert.ok(catalog.recommended.includes(byName('Ghostty').id));
  assert.ok(!catalog.recommended.includes('safari'));
  assert.ok(catalog.recommended.indexOf(byName('Ghostty').id) < catalog.recommended.indexOf(byName('Notes').id));
  assert.ok(catalog.recommended.every(id => catalog.apps.some(app => app.id === id)));
  const metadataCall = service.calls.find(call => call.file === '/usr/bin/osascript');
  assert.ok(!metadataCall.args.includes('/outside/Other.app'));
  assert.ok(!metadataCall.args.includes('/outside/Escape.app'));
  assert.ok(!metadataCall.args.some(arg => arg.includes('/Host.app/')));

  const ghostId = byName('Ghostty').id;
  service.setTime(START + 1001);
  assert.equal((await service.getCatalog()).apps.find(app => app.name === 'Ghostty').id, ghostId);
});

test('Cached catalog coalesces requests and does not expose mutable internal state', async () => {
  const service = fixture();
  const [first, second] = await Promise.all([service.getCatalog(), service.getCatalog()]);
  assert.deepEqual(first, second);
  assert.equal(service.calls.filter(call => call.file === '/usr/bin/mdfind').length, 1);
  assert.equal(service.calls.filter(call => call.file === '/usr/bin/osascript').length, 1);
  first.apps[0].name = 'changed';
  first.recommended.length = 0;
  assert.notDeepEqual(first, await service.getCatalog());
  service.setTime(START + 1001);
  await service.getCatalog();
  assert.equal(service.calls.filter(call => call.file === '/usr/bin/mdfind').length, 2);
});

test('Large inventories are batched and still include Finder', async () => {
  const service = fixture();
  for (let index = 0; index < 105; index++) {
    service.records.set(path(`App ${index}`), row(`App ${index}`, `org.example.app${index}`));
  }
  const catalog = await service.getCatalog();
  const batches = service.calls.filter(call => call.file === '/usr/bin/osascript' && call.args[3].includes('NSMetadataItem'));
  assert.equal(batches.length, 2);
  assert.ok(batches.every(call => call.args.slice(5).length <= 100));
  assert.ok(catalog.apps.some(app => app.id === 'finder'));
  assert.equal(catalog.apps.filter(app => app.name.startsWith('App ')).length, 105);
});

test('Only IDs in the current catalog can launch, without shell or user-supplied arguments', async () => {
  const service = fixture();
  const catalog = await service.getCatalog();
  const ghost = catalog.apps.find(app => app.name === 'Ghostty');
  assert.deepEqual(await service.openCatalogApp(ghost.id), { status: 200, body: { ok: true } });
  const launches = () => service.calls.filter(call => call.file === '/usr/bin/open');
  assert.deepEqual(launches()[0], { file: '/usr/bin/open', args: ['-b', ghost.bundle], options: { timeout: 10000 } });
  for (const value of [ghost.bundle, '/Applications/Ghostty.app', `${ghost.id};open`, '../finder', 'constructor', '', null, `app-${'a'.repeat(20)}`]) {
    assert.deepEqual(await service.openCatalogApp(value), { status: 404, body: { error: '지원하지 않는 앱입니다.' } });
  }
  assert.equal(launches().length, 1);
  service.setLaunchError(new Error('private diagnostic'));
  assert.deepEqual(await service.openCatalogApp(ghost.id), { status: 500, body: { error: '앱을 여는 데 실패했습니다.' } });
  service.records.delete(path('Ghostty'));
  service.setTime(START + 1001);
  assert.equal((await service.openCatalogApp(ghost.id)).status, 404);
  assert.equal(launches().length, 2);
});

test('Icon requests use only listed app paths, validate 96px PNGs, and reuse cached bytes', async () => {
  const service = fixture();
  const catalog = await service.getCatalog();
  const ghost = catalog.apps.find(app => app.name === 'Ghostty');
  const icons = () => service.calls.filter(call => call.file === '/usr/bin/osascript' && call.args[3].includes('NSWorkspace'));
  const [first, second] = await Promise.all([service.getAppIcon(ghost.id), service.getAppIcon(ghost.id)]);
  assert.deepEqual(first, png());
  assert.deepEqual(second, png());
  assert.equal(icons().length, 1);
  assert.equal(icons()[0].args.at(-1), path('Ghostty'));
  first[0] = 0;
  assert.deepEqual(await service.getAppIcon(ghost.id), png());
  assert.equal(await service.getAppIcon('/Applications/Ghostty.app'), null);
  assert.equal(await service.getAppIcon(`app-${'f'.repeat(20)}`), null);
  assert.equal(icons().length, 1);
  service.setIcon(png(192, 192));
  const ego = catalog.apps.find(app => app.name === 'ego lite');
  assert.equal(await service.getAppIcon(ego.id), null);
  service.setIcon(png());
  assert.equal(await service.getAppIcon(ego.id), null);
  service.setTime(START + 10001);
  assert.deepEqual(await service.getAppIcon(ego.id), png());
});

test('Discovery failures do not expose private diagnostics and retain the last successful result', async () => {
  const service = fixture();
  const expected = await service.getCatalog();
  service.setFailure(true);
  service.setTime(START + 1001);
  assert.deepEqual(await service.getCatalog(), expected);
  const fresh = fixture();
  fresh.setFailure(true);
  assert.deepEqual(await fresh.getCatalog(), { apps: [], recommended: [] });
});

test('Safari on the macOS system volume is selectable and ranked by usage like any other app', async () => {
  const service = fixture('/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app');
  service.records.get(path('Safari')).useCount = 100000;
  assert.equal((await service.getCatalog()).recommended[0], 'safari');
  const other = fixture('/outside/Safari.app');
  assert.ok(!(await other.getCatalog()).apps.some(app => app.id === 'safari'));
});
