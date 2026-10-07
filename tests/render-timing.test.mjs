import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { nextQuietSince, shouldSkipIdleFrame, IDLE_LEVEL_THRESHOLD, FRAME_INTERVAL_MS } from '../render-timing.js';
import { mixLevels } from '../activity.js';
import { smoothValue } from '../audio.js';

test('Idle requires two continuous seconds below the mixed-level threshold', () => {
  let quietSince = nextQuietSince(100, 0, false, false, null);
  assert.equal(quietSince, 100);
  quietSince = nextQuietSince(2099, IDLE_LEVEL_THRESHOLD / 2, false, false, quietSince);
  assert.equal(quietSince, 100);
  assert.equal(shouldSkipIdleFrame(2099, 2090, quietSince), false);
  assert.equal(shouldSkipIdleFrame(2100, 2090, quietSince), true);
  assert.equal(shouldSkipIdleFrame(2100, 2100 - FRAME_INTERVAL_MS, quietSince), false);
  assert.equal(shouldSkipIdleFrame(2200, 2100, quietSince), false);
});

test('Sound, transitions and state changes reset idle immediately, including the boundary', () => {
  for (const level of [IDLE_LEVEL_THRESHOLD, 1, NaN, Infinity]) {
    assert.equal(nextQuietSince(3000, level, false, false, 0), null);
  }
  assert.equal(nextQuietSince(3000, 0, true, false, 0), null);
  assert.equal(nextQuietSince(3000, 0, false, true, 0), null);
  assert.equal(shouldSkipIdleFrame(3000, 2990, null), false);
  const restarted = nextQuietSince(3010, 0, false, false, null);
  assert.equal(restarted, 3010);
  assert.equal(shouldSkipIdleFrame(5009, 5000, restarted), false);
});

test('mixLevels never mutates the reusable silent sample, including demo output mutation', () => {
  const silent = Object.freeze({ rms: 0, bands: new Float32Array(96) });
  const signal = { rms: 0.2, bands: new Float32Array(96).fill(0.5) };
  for (const pair of [[silent, silent], [signal, silent], [silent, signal]]) {
    const mixed = mixLevels(...pair);
    assert.notEqual(mixed, silent);
    assert.notEqual(mixed.bands, silent.bands);
    mixed.rms = 1; mixed.bands.fill(1);
    assert.equal(silent.rms, 0);
    assert.ok(silent.bands.every(value => value === 0));
    assert.ok(signal.bands.every(value => value === 0.5));
  }
});

const appSource = await readFile(new URL('../app.js', import.meta.url), 'utf8');
const miniSource = await readFile(new URL('../mini.js', import.meta.url), 'utf8');

// Evaluate only the actual frame functions with inert inputs, without browser startup or capture.
function appLoop() {
  const rendered = [], scheduled = [], typing = new Set();
  const input = { mic: { rms: 0, bands: new Float32Array(96) }, app: { rms: 0, bands: new Float32Array(96) } };
  const state = { mode: 'idle', micEnabled: false, micPending: false, gain: 1.8, softness: 0.65, level: 0, micLevel: 0, micMeter: 0, appLevel: 0, bands: new Float32Array(96), motion: true };
  const context = {
    state, startingSession: false, renderRevision: 0, nextQuietSince, shouldSkipIdleFrame, smoothValue, mixLevels,
    performance: { now: () => 0 }, requestAnimationFrame: callback => scheduled.push(callback),
    SILENT_SAMPLE: Object.freeze({ rms: 0, bands: new Float32Array(96) }),
    mic: { sample: () => input.mic }, appAudio: { sample: () => input.app },
    microphoneMeter: () => 0,
    $: id => ({ classList: { contains: () => typing.has(id) } }),
    visual: { render: value => rendered.push(value) },
  };
  const start = appSource.indexOf('let previous = performance.now()');
  const end = appSource.indexOf('\nrequestAnimationFrame(frame);', start);
  runInNewContext(appSource.slice(start, end) + '\nthis.tick = frame;', context);
  // Suppress unrelated HUD writes without altering frame timing or render decisions.
  const tick = now => { runInNewContext('uiElapsed = -100;', context); context.tick(now); };
  return { tick, context, state, input, rendered, scheduled, typing };
}

test('App skipped frames retain previous time; sound on either input wakes the next rAF', () => {
  for (const source of ['mic', 'app']) {
    const loop = appLoop();
    loop.state.micEnabled = source === 'mic';
    loop.state.mode = source === 'app' ? 'app' : 'live';
    loop.tick(0); loop.tick(1990); loop.tick(2000);
    assert.equal(loop.rendered.length, 2);
    loop.tick(2023);
    assert.equal(loop.rendered.length, 3);
    assert.equal(loop.rendered.at(-1).dt, 0.033);
    loop.tick(2030);
    assert.equal(loop.rendered.length, 3);
    loop.input[source].rms = 0.2;
    loop.tick(2035);
    assert.equal(loop.rendered.length, 4);
    assert.equal(loop.rendered.at(-1).dt, 0.012);
    assert.equal(loop.scheduled.length, 6);
    loop.tick(10000);
    assert.equal(loop.rendered.at(-1).dt, 0.08);
  }
});

test('App mode/UI changes, pending connection and text transitions prevent idle skipping', () => {
  const changes = [
    loop => { loop.context.renderRevision++; },
    loop => { loop.context.startingSession = true; },
    loop => { loop.state.micPending = true; },
    loop => { loop.state.mode = 'requesting'; },
    loop => { loop.state.mode = 'appconnecting'; },
    loop => { loop.state.mode = 'demo'; },
    loop => { loop.typing.add('core-word'); },
    loop => { loop.typing.add('task-state'); },
    loop => { loop.typing.add('task-summary'); },
  ];
  for (const change of changes) {
    const loop = appLoop();
    loop.tick(0); loop.tick(1990); loop.tick(2000);
    assert.equal(loop.rendered.length, 2);
    change(loop);
    loop.tick(2005);
    assert.equal(loop.rendered.length, 3);
  }
});

test('Mini caps frames at 29 ms, re-registers rAF and accumulates dt with the existing cap', () => {
  const rendered = [], scheduled = [];
  const context = {
    performance: { now: () => 0 }, FRAME_INTERVAL_MS, smoothValue,
    requestAnimationFrame: callback => scheduled.push(callback),
    audio: { sample: () => ({ rms: 0, bands: new Float32Array(96) }) },
    scene: { render: value => rendered.push(value) }, motion: true,
  };
  const start = miniSource.indexOf('let previous = performance.now()');
  const end = miniSource.indexOf('\nrequestAnimationFrame(frame);', start);
  runInNewContext(miniSource.slice(start, end) + '\nthis.tick = frame;', context);
  for (const now of [16, 32, 33, 49, 65, 66, 1000]) context.tick(now);
  assert.deepEqual(rendered.map(value => value.dt), [0.032, 0.033, 0.08]);
  assert.deepEqual(rendered.map(value => value.time), [0.032, 0.065, 0.14500000000000002]);
  assert.equal(scheduled.length, 7);
});
