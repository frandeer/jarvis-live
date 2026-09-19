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
test('Feed adds each summary once, in order, while retaining only live current state', async () => {
  const oldFetch = globalThis.fetch, now = Date.now();
  const base = { schemaVersion: 1, source: 'aion-local-task', keyword: '확인 중', detail: '짧은 요약', status: 'review' };
  const events = [{ ...base, id: 'older', updatedAt: now - 20000, expiresAt: now - 10000 }, { ...base, id: 'newer', updatedAt: now, expiresAt: now + 20000 }];
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ events }) });
  try {
    const seen = [], feed = new ActivityFeed(event => seen.push(event.id));
    await feed.poll(); await feed.poll();
    assert.deepEqual(seen, ['older', 'newer']);
    assert.equal(feed.value().id, 'newer');
  } finally { globalThis.fetch = oldFetch; }
});
