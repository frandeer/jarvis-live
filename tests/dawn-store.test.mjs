import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../dawn/store.js';

function mockIndexedDB() {
  const entries = new Map(); let initialized = false;
  const db = {
    objectStoreNames: { contains: () => initialized },
    createObjectStore() { initialized = true; }, close() {},
    transaction() {
      const tx = {};
      tx.objectStore = () => ({
        get(key) { return request(() => entries.get(key)); },
        put(value, key) { return request(() => entries.set(key, value)); },
        delete(key) { return request(() => entries.delete(key)); },
      });
      function request(action) {
        const req = {};
        queueMicrotask(() => {
          try { req.result = action(); req.onsuccess?.(); queueMicrotask(() => tx.oncomplete?.()); }
          catch (error) { req.error = error; req.onerror?.(); }
        });
        return req;
      }
      return tx;
    },
  };
  return { open() { const req = { result: db }; queueMicrotask(() => { if (!initialized) req.onupgradeneeded?.(); req.onsuccess?.(); }); return req; } };
}
class Folder {
  constructor() { this.files = new Map(); this.permission = 'granted'; this.requestCount = 0; this.writes = 0; }
  async queryPermission() { return this.permission; }
  async requestPermission() { this.requestCount++; return this.permission; }
  async getFileHandle(name, options) {
    if (!this.files.has(name)) {
      if (!options?.create) throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
      this.files.set(name, '');
    }
    const files = this.files, self = this;
    return {
      async getFile() { const content = files.get(name); return { size: new TextEncoder().encode(content).length, async text() { return content; } }; },
      async createWritable() {
        let content;
        return { async write(value) { content = value; }, async close() { self.writes++; files.set(name, content); }, async abort() {} };
      },
    };
  }
  put(data) { this.files.set('dawn-favorites.json', typeof data === 'string' ? data : JSON.stringify(data)); }
  data() { return JSON.parse(this.files.get('dawn-favorites.json')); }
  remove() { this.files.delete('dawn-favorites.json'); }
}
function setup(t) {
  const prior = new Map();
  const set = (key, value) => {
    prior.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  };
  const values = new Map();
  set('localStorage', { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) });
  set('indexedDB', mockIndexedDB());
  set('showDirectoryPicker', async () => { throw Object.assign(new Error('cancel'), { name: 'AbortError' }); });
  set('chrome', undefined);
  t.after(() => { for (const [key, descriptor] of prior) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]; });
  return { values, choose: folder => { globalThis.showDirectoryPicker = async () => folder; } };
}
const first = { links: [{ title: '첫 번째', url: 'https://example.com/', group: '작업' }], city: { name: '서울', latitude: 37.5, longitude: 127, region: '서울특별시' }, groups: ['기본', '작업', '비어 있는 그룹'] };
const second = { links: [{ title: '둘째', url: 'https://example.org/' }], city: null, groups: ['기본', '여행'] };

test('Defaults to local storage and preserves groups, order and empty groups', async t => {
  setup(t); const store = createStore(); t.after(() => store.destroy());
  assert.deepEqual((await store.load()).data, null);
  const saved = await store.save(first);
  assert.equal(saved.mode, 'local'); assert.deepEqual(saved.data, first);
  saved.data.groups.push('mutated');
  assert.deepEqual((await store.refresh()).data, first);
});

test('Rejects unsafe URLs, invalid cities and excessive data without changing saved data', async t => {
  setup(t); const store = createStore(); t.after(() => store.destroy()); await store.save(first);
  for (const url of ['javascript:alert(1)', 'file:///tmp/x', 'data:text/html,hello', 'https://user:pass@example.com/', 'not a url']) {
    const response = await store.save({ links: [{ title: 'x', url }], city: null });
    assert.equal(response.mode, 'error', url); assert.deepEqual(response.data, first, url);
  }
  for (const bad of [
    { links: [], city: { name: 'x', latitude: 91, longitude: 0 } },
    { links: [], city: { name: 'x', latitude: 0, longitude: Infinity } },
    { links: Array(1001).fill({ title: 'x', url: 'https://example.com/' }), city: null },
    { links: [], city: null, groups: ['같음', '같음'] },
    { links: [{ title: 'x', url: `https://example.com/${'가'.repeat(500)}` }], city: null },
    { links: [], city: null, unrecognized: 'preserve rather than discard' },
    { links: [{ title: 'x', url: 'https://example.com/', unknown: true }], city: null },
  ]) assert.equal((await store.save(bad)).mode, 'error');
  assert.deepEqual((await store.load()).data, first);
});

test('Supports at least 300 favorites, long labels and 40-character groups', async t => {
  setup(t); const store = createStore(); t.after(() => store.destroy());
  const data = { links: Array.from({ length: 300 }, (_, i) => ({ title: 'a'.repeat(160), url: `https://example.com/${i}`, group: '가'.repeat(40) })), city: null, groups: ['가'.repeat(40), '빈 그룹'] };
  const result = await store.save(data);
  assert.equal(result.mode, 'local'); assert.deepEqual(result.data, data);
});

test('Connect creates a new file from local data and syncs subsequent changes', async t => {
  const env = setup(t), folder = new Folder(); env.choose(folder); const store = createStore(); t.after(() => store.destroy());
  await store.save(first);
  const connected = await store.connect(); assert.equal(connected.mode, 'synced'); assert.deepEqual(folder.data(), first);
  assert.equal((await store.save(second)).mode, 'synced'); assert.deepEqual(folder.data(), second);
  assert.equal(folder.requestCount, 0);
});

test('Existing file is imported on a new browser and is never overwritten merely by connecting', async t => {
  const env = setup(t), folder = new Folder(); folder.put(first); env.choose(folder);
  const store = createStore(); t.after(() => store.destroy());
  assert.deepEqual((await store.connect()).data, first); assert.equal(folder.writes, 0);
  assert.deepEqual((await store.load()).data, first);
});

test('Different local and existing file contents need an explicit conflict choice', async t => {
  const env = setup(t), folder = new Folder(); folder.put(second); env.choose(folder);
  const store = createStore(); t.after(() => store.destroy()); await store.save(first);
  const res = await store.connect();
  assert.equal(res.mode, 'conflict'); assert.deepEqual(res.data, first); assert.deepEqual(res.remoteData, second);
  assert.deepEqual(folder.data(), second); assert.equal(folder.writes, 0);
  assert.deepEqual((await store.useRemote()).data, second); assert.equal(folder.writes, 0);
});

test('External changes import automatically only while local data remains unchanged', async t => {
  const env = setup(t), folder = new Folder(); folder.put(first); env.choose(folder);
  const store = createStore(); t.after(() => store.destroy()); await store.connect();
  folder.put(second); const changed = await store.refresh();
  assert.equal(changed.mode, 'synced'); assert.deepEqual(changed.data, second); assert.equal(folder.writes, 0);
  assert.deepEqual((await store.load()).data, second);
});

test('Simultaneous changes and deleted files require confirmation to overwrite or recreate', async t => {
  const env = setup(t), folder = new Folder(); folder.put(first); env.choose(folder);
  const store = createStore(); t.after(() => store.destroy()); await store.connect();
  folder.put(second);
  const mine = { links: [{ title: '내 변경', url: 'https://local.example/' }], city: null };
  const response = await store.save(mine);
  assert.equal(response.mode, 'conflict'); assert.deepEqual(response.data, mine); assert.deepEqual(response.remoteData, second); assert.deepEqual(folder.data(), second);
  assert.equal((await store.useLocal()).mode, 'synced'); assert.deepEqual(folder.data(), mine);
  folder.remove(); const removed = await store.refresh();
  assert.equal(removed.mode, 'conflict'); assert.deepEqual(removed.data, mine); assert.equal(removed.remoteData, null);
  assert.equal((await store.useLocal()).mode, 'synced'); assert.deepEqual(folder.data(), mine);
});

test('A changed conflict file requires a fresh decision', async t => {
  const env = setup(t), folder = new Folder(); folder.put(first); env.choose(folder);
  const store = createStore(); t.after(() => store.destroy()); await store.connect();
  folder.put(second); await store.save({ links: [{ title: '내 변경', url: 'https://local.example/' }], city: null });
  folder.put(first); const response = await store.useLocal();
  assert.equal(response.mode, 'conflict'); assert.deepEqual(response.remoteData, first); assert.deepEqual(folder.data(), first);
});

test('Invalid files stay untouched and permission is requested only explicitly', async t => {
  const env = setup(t), folder = new Folder(); folder.put('{broken'); env.choose(folder);
  const store = createStore(); t.after(() => store.destroy()); await store.save(first);
  assert.equal((await store.connect()).mode, 'error'); assert.equal(folder.files.get('dawn-favorites.json'), '{broken');
  folder.put(second); folder.permission = 'prompt';
  assert.equal((await store.refresh()).mode, 'permission'); assert.equal(folder.requestCount, 0);
  assert.equal((await store.save(first)).mode, 'permission'); assert.equal(folder.requestCount, 0);
  folder.permission = 'granted'; assert.equal((await store.reconnect()).mode, 'conflict'); assert.equal(folder.requestCount, 1);
});

test('Cancelled selection and disconnect retain local data without deleting the file', async t => {
  const env = setup(t), folder = new Folder(); env.choose(folder);
  const store = createStore(); t.after(() => store.destroy()); await store.save(first); await store.connect();
  globalThis.showDirectoryPicker = async () => { throw Object.assign(new Error('cancel'), { name: 'AbortError' }); };
  assert.deepEqual((await store.connect()).data, first); assert.deepEqual(folder.data(), first);
  const disconnected = await store.disconnect(); assert.equal(disconnected.mode, 'local'); assert.deepEqual(disconnected.data, first); assert.deepEqual(folder.data(), first);
  await store.save(second); assert.deepEqual(folder.data(), first);
});

test('An empty selected folder does not create placeholder data for a new user', async t => {
  const env = setup(t), folder = new Folder(); env.choose(folder); const store = createStore(); t.after(() => store.destroy());
  const connected = await store.connect(); assert.equal(connected.mode, 'synced'); assert.equal(connected.data, null); assert.equal(folder.files.size, 0);
  assert.equal((await store.save(first)).mode, 'synced'); assert.deepEqual(folder.data(), first);
});

test('Extension storage is preferred and other extension windows receive changes', async t => {
  const env = setup(t), values = new Map(), listeners = new Set();
  const callbacks = [];
  globalThis.chrome = {
    runtime: { id: 'test-extension' },
    storage: {
      local: {
        async get(key) { return { [key]: values.get(key) }; },
        async set(entries) {
          const changes = {};
          for (const [key, value] of Object.entries(entries)) { changes[key] = { oldValue: values.get(key), newValue: value }; values.set(key, structuredClone(value)); }
          for (const listener of listeners) listener(changes, 'local');
        },
      },
      onChanged: { addListener: listener => listeners.add(listener), removeListener: listener => listeners.delete(listener) },
    },
  };
  const firstStore = createStore(() => callbacks.push('own'));
  let resolveOther;
  const otherChanged = new Promise(resolve => { resolveOther = resolve; });
  const secondStore = createStore(value => { callbacks.push('other'); resolveOther(value); });
  t.after(async () => { await firstStore.destroy(); await secondStore.destroy(); });
  await firstStore.load(); await secondStore.load();
  assert.equal((await firstStore.save(first)).mode, 'local');
  const notification = await otherChanged;
  assert.deepEqual(notification.data, first);
  assert.deepEqual((await secondStore.refresh()).data, first);
  assert.equal(callbacks.includes('own'), false);
  assert.equal(env.values.size, 0);
});

test('Refreshing re-reads local changes made by another tab', async t => {
  setup(t); const one = createStore(), two = createStore(); t.after(async () => { await one.destroy(); await two.destroy(); });
  await one.load(); await two.load();
  await one.save(first); assert.deepEqual((await two.refresh()).data, first);
  await two.save(second); assert.deepEqual((await one.refresh()).data, second);
});

test('A stale tab cannot overwrite another tab’s newer local changes', async t => {
  setup(t); const one = createStore(), two = createStore(); t.after(async () => { await one.destroy(); await two.destroy(); });
  await one.load(); await two.load();
  await one.save(first);
  const attempted = await two.save(second);
  assert.equal(attempted.mode, 'error'); assert.deepEqual(attempted.data, second); assert.deepEqual(attempted.latestData, first);
  assert.deepEqual((await one.refresh()).data, first);
});

test('Conflict choices do not discard a newer local edit from another tab', async t => {
  const env = setup(t), folder = new Folder(); folder.put(first); env.choose(folder);
  const one = createStore(), two = createStore(); t.after(async () => { await one.destroy(); await two.destroy(); });
  await one.connect(); await two.load();
  folder.put(second);
  const mine = { links: [{ title: '첫 편집', url: 'https://one.example/' }], city: null };
  const theirs = { links: [{ title: '둘째 편집', url: 'https://two.example/' }], city: null };
  assert.equal((await one.save(mine)).mode, 'conflict');
  await two.refresh(); assert.equal((await two.save(theirs)).mode, 'conflict');
  const response = await one.useRemote();
  assert.equal(response.mode, 'conflict'); assert.deepEqual(response.data, theirs); assert.deepEqual(response.remoteData, second);
  assert.deepEqual((await one.refresh()).data, theirs);
});
