import test from 'node:test';
import assert from 'node:assert/strict';
import { AppAudio } from '../app-audio.js';

test('Connected start response enables metrics; stale frames expire; stop closes transport', async () => {
  const originalFetch = globalThis.fetch, originalEvents = globalThis.EventSource;
  let source;
  const requests = [];
  globalThis.EventSource = class {
    constructor() { source = this; queueMicrotask(() => this.onopen()); }
    close() { this.closed = true; }
  };
  globalThis.fetch = async (url) => {
    requests.push(url);
    return { ok: true, json: async () => ({ phase: url.endsWith('/start') ? 'connected' : 'idle', source: 'Test' }) };
  };
  try {
    const statuses = [];
    const bridge = new AppAudio(packet => statuses.push(packet));
    await bridge.start();
    assert.equal(bridge.ready, true);
    source.onmessage({ data: JSON.stringify({ type: 'level', rms: 0.1, bands: Array(96).fill(0.6) }) });
    assert.equal(bridge.sample().rms, 0.1);
    bridge.lastPacket -= 1000;
    assert.equal(bridge.sample().rms, 0);
    bridge.stop();
    assert.equal(source.closed, true);
    assert.equal(bridge.ready, false);
    assert.deepEqual(requests, ['/api/bridge/start', '/api/bridge/stop']);
    assert.equal(statuses[0].phase, 'connected');
  } finally { globalThis.fetch = originalFetch; globalThis.EventSource = originalEvents; }
});
