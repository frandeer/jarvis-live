import test from 'node:test';
import assert from 'node:assert/strict';
import { ConnectionLease } from '../connection-lease.mjs';
import { resumeCandidate } from '../resume-state.js';
import { AppAudio } from '../app-audio.js';

test('Refresh reattaches during grace, while closed last client expires', () => {
  let expired = 0, timer = null;
  const timers = { setTimeout: callback => { timer = callback; return 1; }, clearTimeout: () => { timer = null; } };
  const lease = new ConnectionLease(() => expired++, 10000, timers);
  const detach = lease.attach(); detach();
  assert.ok(timer);
  const detachAgain = lease.attach();
  assert.equal(timer, null);
  assert.equal(expired, 0);
  detachAgain(); timer();
  assert.equal(expired, 1);
});
test('Explicit disconnect cancels grace and repeated detach cannot underflow', () => {
  let timer = null;
  const timers = { setTimeout: callback => { timer = callback; return 1; }, clearTimeout: () => { timer = null; } };
  const lease = new ConnectionLease(() => {}, 10000, timers);
  const detach = lease.attach(); detach(); detach(); lease.cancel();
  assert.equal(lease.count, 0); assert.equal(timer, null);
});
test('Only recent same-tab capture metadata can request a resume', () => {
  const now = 50000;
  assert.ok(resumeCandidate({ captureId: 'test', pausedAt: now - 9000 }, now));
  assert.equal(resumeCandidate({ captureId: 'test', pausedAt: now - 10001 }, now), null);
  assert.equal(resumeCandidate({ captureId: 'test', pausedAt: now + 100 }, now), null);
});
test('Resume reads existing capture only and never creates or stops another capture', async () => {
  const oldFetch = globalThis.fetch, oldEvents = globalThis.EventSource;
  const requests = [];
  let currentId = 'same';
  globalThis.EventSource = class { constructor() { queueMicrotask(() => this.onopen()); } close() {} };
  globalThis.fetch = async url => { requests.push(url); return { ok: true, json: async () => ({ phase: 'connected', captureId: currentId }) }; };
  try {
    const bridge = new AppAudio(() => {});
    assert.equal(await bridge.resume('same'), true);
    assert.equal(bridge.captureId, 'same');
    bridge.stop(false);
    currentId = 'different';
    assert.equal(await bridge.resume('same'), false);
    assert.deepEqual(requests, ['/api/bridge/status', '/api/bridge/status']);
  } finally { globalThis.fetch = oldFetch; globalThis.EventSource = oldEvents; }
});
