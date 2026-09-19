import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { AudioBridge, validLevel } from '../bridge.mjs';

test('Bridge accepts bounded 96-band metrics only, never raw audio', () => {
  const valid = { type: 'level', rms: 0.2, bands: Array(96).fill(0.5) };
  assert.equal(validLevel(valid), true);
  for (const invalid of [{ ...valid, rms: Infinity }, { ...valid, rms: -1 }, { ...valid, bands: [0] }, { ...valid, bands: Array(96).fill(NaN) }, { type: 'audio', data: 'raw' }]) assert.equal(validLevel(invalid), false);
});

test('Metrics are accepted only during connected state and errors are preserved', () => {
  const bridge = new AudioBridge('/nonexistent');
  const events = [];
  bridge.on('event', event => events.push(event));
  bridge.receive({ type: 'level', rms: 0.2, bands: Array(96).fill(0.5) });
  assert.equal(events.length, 0);
  bridge.receive({ type: 'status', phase: 'connected', source: 'Test audio' });
  bridge.receive({ type: 'level', rms: 0.2, bands: Array(96).fill(0.5), privateData: 'not forwarded' });
  assert.equal(events.at(-1).rms, 0.2);
  assert.equal(events.at(-1).privateData, undefined);
  bridge.receive({ type: 'status', phase: 'error', message: 'Denied' });
  bridge.receive({ type: 'status', phase: 'stopped' });
  assert.equal(bridge.status().phase, 'error');
});

test('Only one helper starts; stop closes stdin and blocks restart until exit', () => {
  let launches = 0;
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.kill = () => {};
  const bridge = new AudioBridge('/test', () => { launches++; return child; });
  bridge.supported = true;
  bridge.start(); bridge.start();
  assert.equal(launches, 1);
  bridge.stop();
  assert.equal(child.stdin.writableEnded, true);
  assert.throws(() => bridge.start(), /종료/);
  child.emit('close');
  assert.equal(bridge.status().phase, 'idle');
  assert.equal(bridge.child, null);
});
