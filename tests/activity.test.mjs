import test from 'node:test';
import assert from 'node:assert/strict';
import { coreCaption, mixLevels, validActivity, ActivityFeed } from '../activity.js';

test('Microphone and app levels combine without cancelling or doubling audio', () => {
  const merged = mixLevels({ rms: 0.15, bands: Array(96).fill(0.8) }, { rms: 0.25, bands: Array(96).fill(0.4) });
  assert.equal(merged.rms, 0.25);
  assert.ok(Math.abs(merged.bands[0] - 0.8) < 1e-6);
  assert.equal(merged.bands.length, 96);
});
test('Center distinguishes both voices and only explicit task metadata', () => {
  const input = { demo: false, micActive: true, appActive: true, micLevel: 0, appLevel: 0, requesting: false, activity: null };
  assert.equal(coreCaption(input).text, '대기 중');
  assert.equal(coreCaption({ ...input, micLevel: 0.4 }).kind, 'listening');
  assert.equal(coreCaption({ ...input, appLevel: 0.4 }).kind, 'speaking');
  assert.equal(coreCaption({ ...input, appLevel: 0.4, micLevel: 0.4 }).kind, 'duplex');
  assert.equal(coreCaption({ ...input, activity: { keyword: '코드 수정 중', status: 'working' } }).text, '코드 수정 중');
  assert.equal(coreCaption({ ...input, demo: true }).kind, 'demo');
});
test('Expired or untrusted task metadata cannot masquerade as current work', () => {
  const now = Date.now();
  const event = { schemaVersion: 1, source: 'aion-local-task', updatedAt: now, expiresAt: now + 10000, keyword: '코드 수정 중', detail: '입력 경로 수정', status: 'working' };
  assert.equal(validActivity(event, now), event);
  assert.equal(validActivity(event, now + 11000), null);
  assert.equal(validActivity({ ...event, source: 'guessed-from-audio' }), null);
  assert.equal(validActivity({ ...event, keyword: 'x'.repeat(100) }), null);
});
test('Feed orders records by time, follows updates and deletions, and retains only live current state', async () => {
  const oldFetch = globalThis.fetch, now = Date.now();
  const base = { schemaVersion: 1, source: 'aion-local-task', keyword: '확인 중', detail: '짧은 요약', status: 'review' };
  let events = [{ ...base, id: 'newer', updatedAt: now, expiresAt: now + 20000 }, { ...base, id: 'older', updatedAt: now - 20000, expiresAt: now - 10000 }, null];
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ events }) });
  try {
    const seen = [], feed = new ActivityFeed((items, previous) => seen.push({ ids: items.map(event => event.id), previous: previous?.id }));
    await feed.poll(); await feed.poll();
    assert.deepEqual(seen, [{ ids: ['newer', 'older'], previous: undefined }]);
    assert.equal(feed.value().id, 'newer');
    events = [...events, { ...base, id: 'latest', status: 'working', updatedAt: now + 1, expiresAt: now + 20000 }];
    await feed.poll();
    assert.deepEqual(seen.at(-1), { ids: ['latest', 'newer', 'older'], previous: 'newer' });
    assert.equal(feed.value().id, 'latest');
    events = events.map(event => event?.id === 'latest' ? { ...event, status: 'complete' } : event);
    await feed.poll();
    assert.equal(feed.value().status, 'complete');
    assert.equal(seen.at(-1).previous, 'latest');
    events = events.filter(event => event?.id !== 'latest');
    await feed.poll();
    assert.deepEqual(seen.at(-1), { ids: ['newer', 'older'], previous: 'latest' });
    events = [];
    await feed.poll();
    assert.equal(feed.latest, null);
    assert.equal(feed.value(), null);
    assert.deepEqual(seen.at(-1).ids, []);
  } finally { globalThis.fetch = oldFetch; }
});

test('Feed keeps the newest twenty records and breaks equal timestamps by later insertion', async () => {
  const oldFetch = globalThis.fetch, now = Date.now();
  const base = { schemaVersion: 1, source: 'aion-local-task', keyword: '검토', detail: '기록', status: 'review', expiresAt: now + 10000 };
  const events = Array.from({ length: 25 }, (_, index) => ({ ...base, id: String(index), updatedAt: now - index * 1000 })).reverse();
  events.push({ ...base, id: '같은 시각', updatedAt: now });
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ events }) });
  try {
    let result;
    const feed = new ActivityFeed(items => { result = items; });
    await feed.poll();
    assert.equal(result.length, 20);
    assert.deepEqual(result.slice(0, 3).map(event => event.id), ['같은 시각', '0', '1']);
    assert.equal(result.at(-1).id, '18');
  } finally { globalThis.fetch = oldFetch; }
});
