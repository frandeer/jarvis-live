import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { nextQuietSince, shouldSkipIdleFrame, shouldSkipFrame, nextActiveFrameTime, nextAdaptiveQuality, isIdleThrottled, IDLE_LEVEL_THRESHOLD, ACTIVE_FRAME_INTERVAL_MS, FRAME_INTERVAL_MS } from '../render-timing.js';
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

test('Active cap tolerates 60Hz jitter and carries cadence across 120/144Hz vsyncs', () => {
  assert.equal(shouldSkipFrame(15, 0, null), false);
  assert.equal(shouldSkipFrame(14.9, 0, null), true);
  let jitterPrevious = 0, jitterCadence = 0;
  for (let frame = 1; frame <= 120; frame++) {
    const now = frame * 1000 / 60 + (frame % 2 ? 0.4 : -0.4);
    assert.equal(shouldSkipFrame(now, jitterPrevious, null, ACTIVE_FRAME_INTERVAL_MS, jitterCadence), false);
    jitterPrevious = now; jitterCadence = nextActiveFrameTime(now, jitterCadence);
  }
  for (const hz of [60, 120, 144]) {
    let previous = 0, activePrevious = 0;
    const frames = [];
    for (let frame = 1; frame <= hz * 10; frame++) {
      const now = frame * 1000 / hz;
      if (shouldSkipFrame(now, previous, null, ACTIVE_FRAME_INTERVAL_MS, activePrevious)) continue;
      frames.push(frame); previous = now;
      activePrevious = nextActiveFrameTime(now, activePrevious);
    }
    // Within ~3% of 60fps: the schedule never runs ahead of real frames, so 144Hz lands slightly above 60.
    assert.ok(frames.length >= 599 && frames.length <= 620, `${hz}Hz: ${frames.length} frames`);
    if (hz === 60) assert.equal(frames.length, 600);
    if (hz === 144) assert.ok(frames.slice(1).every((frame, i) => [2, 3].includes(frame - frames[i])));
  }
  for (const now of [1999, 2000, 2028, 2029, 2100]) {
    if (isIdleThrottled(now, 0)) assert.equal(shouldSkipFrame(now, 2000, 0), shouldSkipIdleFrame(now, 2000, 0));
  }
  assert.equal(shouldSkipFrame(28, 0, null, FRAME_INTERVAL_MS), true);
  assert.equal(shouldSkipFrame(29, 0, null, FRAME_INTERVAL_MS), false);
  assert.equal(nextActiveFrameTime(10000, 0), 10000);
});

test('Adaptive quality steps down only after sustained active slow rendering', () => {
  let quality = null;
  for (let now = 0; now <= 2400; now += 40) quality = nextAdaptiveQuality(quality, now);
  assert.equal(quality.tier, 0);
  for (let now = 2440; now <= 2600; now += 40) quality = nextAdaptiveQuality(quality, now);
  assert.equal(quality.tier, 1);
  for (let now = 2640; now <= 6000; now += 40) quality = nextAdaptiveQuality(quality, now);
  assert.equal(quality.tier, 2);
  for (let now = 6016; now <= 12000; now += 16) quality = nextAdaptiveQuality(quality, now, { tier: 0 });
  assert.equal(quality.tier, 2);
});

test('Adaptive quality rejects short spikes, idle/hidden time and wake-up frames', () => {
  let quality = null;
  for (let now = 0; now < 2000; now += 16) quality = nextAdaptiveQuality(quality, now);
  quality = nextAdaptiveQuality(quality, 2200);
  for (let now = 2216; now < 6000; now += 16) quality = nextAdaptiveQuality(quality, now);
  assert.equal(quality.tier, 0);
  for (const options of [{ active: false }, { visible: false }]) {
    for (let now = 6000; now < 12000; now += 40) quality = nextAdaptiveQuality(quality, now, options);
    assert.equal(quality.tier, 0);
    assert.equal(quality.ema, null);
    quality = nextAdaptiveQuality(quality, 100000);
    assert.equal(quality.ema, null);
    quality = nextAdaptiveQuality(quality, 100400);
    assert.equal(quality.ema, null);
    quality = nextAdaptiveQuality(quality, 100416);
    assert.equal(quality.ema, null);
    quality = nextAdaptiveQuality(quality, 100512);
    assert.equal(quality.tier, 0);
  }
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
  const rendered = [], scheduled = [], typing = new Set(), sampled = { mic: 0, app: 0 }, listeners = {};
  const refreshed = { activity: 0, clock: 0, usage: 0 };
  const input = { mic: { rms: 0, bands: new Float32Array(96) }, app: { rms: 0, bands: new Float32Array(96) } };
  const state = { mode: 'idle', micEnabled: false, micPending: false, gain: 1.8, softness: 0.65, level: 0, micLevel: 0, micMeter: 0, appLevel: 0, bands: new Float32Array(96), motion: true };
  const context = {
    state, startingSession: false, renderRevision: 0, nextQuietSince, isIdleThrottled, shouldSkipFrame, nextActiveFrameTime, nextAdaptiveQuality, ACTIVE_FRAME_INTERVAL_MS, FRAME_INTERVAL_MS, smoothValue, mixLevels,
    document: { hidden: false, addEventListener: (name, callback) => { listeners[name] = callback; } },
    wakeRendering: () => { context.renderRevision++; },
    pollActivity: () => refreshed.activity++, updateClock: () => refreshed.clock++, refreshUsage: () => refreshed.usage++,
    performance: { now: () => 0 }, requestAnimationFrame: callback => scheduled.push(callback),
    SILENT_SAMPLE: Object.freeze({ rms: 0, bands: new Float32Array(96) }),
    mic: { sample: () => { sampled.mic++; return input.mic; } }, appAudio: { sample: () => { sampled.app++; return input.app; } },
    microphoneMeter: () => 0,
    $: id => ({ classList: { contains: () => typing.has(id) } }),
    visual: { qualityTier: 0, render: value => rendered.push(value), setQualityTier(tier) { this.qualityTier = tier; } },
  };
  const start = appSource.indexOf('let previous = performance.now()');
  const end = appSource.indexOf('\nrequestAnimationFrame(frame);', start);
  runInNewContext(appSource.slice(start, end) + '\nthis.tick = frame;', context);
  // Suppress unrelated HUD writes without altering frame timing or render decisions.
  const tick = now => { runInNewContext('uiElapsed = -100;', context); context.tick(now); };
  return { tick, context, state, input, rendered, scheduled, typing, sampled, listeners, refreshed };
}

test('App skipped frames retain previous time; sound on either input wakes the next rAF', () => {
  for (const source of ['mic', 'app']) {
    const loop = appLoop();
    loop.state.micEnabled = source === 'mic';
    loop.state.mode = source === 'app' ? 'app' : 'live';
    loop.tick(16); loop.tick(1990); loop.tick(2000);
    assert.equal(loop.rendered.length, 2);
    loop.tick(2023);
    assert.equal(loop.rendered.length, 3);
    assert.equal(loop.rendered.at(-1).dt, 0.033);
    loop.tick(2030);
    assert.equal(loop.rendered.length, 3);
    loop.input[source].rms = 0.2;
    loop.tick(2035);
    assert.equal(loop.rendered.length, 3);
    loop.tick(2040);
    assert.equal(loop.rendered.length, 4);
    assert.equal(loop.rendered.at(-1).dt, 0.017);
    assert.equal(loop.sampled[source], 7);
    assert.equal(loop.scheduled.length, 7);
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
    loop.tick(16); loop.tick(1990); loop.tick(2000);
    assert.equal(loop.rendered.length, 2);
    change(loop);
    loop.tick(2005);
    assert.equal(loop.rendered.length, 3);
  }
});

test('Hidden frames skip sampling/rendering; visibility wake resets dt and refreshes once', () => {
  const loop = appLoop();
  loop.state.micEnabled = true; loop.state.mode = 'app';
  loop.tick(16);
  loop.context.document.hidden = true;
  loop.listeners.visibilitychange();
  loop.tick(10000);
  assert.deepEqual(loop.sampled, { mic: 1, app: 1 });
  assert.equal(loop.rendered.length, 1);
  assert.deepEqual(loop.refreshed, { activity: 0, clock: 0, usage: 0 });
  loop.context.performance.now = () => 10000;
  loop.context.document.hidden = false;
  loop.listeners.visibilitychange();
  assert.deepEqual(loop.refreshed, { activity: 1, clock: 1, usage: 1 });
  loop.tick(10016);
  assert.equal(loop.rendered.at(-1).dt, 0.016);
  assert.equal(runInNewContext('adaptiveQuality.ema', loop.context), null);
});

test('Periodic dashboard refreshes are no-ops while hidden', () => {
  const intervals = [], calls = { activity: 0, clock: 0, usage: 0 };
  const context = {
    document: { hidden: true }, activity: { poll: () => calls.activity++ },
    clockParts: () => { calls.clock++; return { date: '', time: '' }; },
    renderUsage: () => calls.usage++, $: () => ({}),
    setInterval: (callback, delay) => intervals.push({ callback, delay }),
  };
  const start = appSource.indexOf('function pollActivity()');
  const end = appSource.indexOf('\nappAudio.availability()', start);
  runInNewContext(appSource.slice(start, end), context);
  for (const { callback } of intervals) callback();
  assert.deepEqual(calls, { activity: 0, clock: 0, usage: 0 });
  context.document.hidden = false;
  for (const { callback } of intervals) callback();
  assert.deepEqual(calls, { activity: 1, clock: 1, usage: 1 });
  assert.deepEqual(intervals.map(item => item.delay), [1000, 250, 30000]);
});

test('App software rendering caps active frames; adaptation never sees idle frame intervals', () => {
  const software = appLoop();
  software.context.visual.lowPower = true;
  software.context.visual.qualityTier = 2;
  software.state.mode = 'demo';
  for (const now of [16, 32, 48, 64]) software.tick(now);
  assert.equal(software.rendered.length, 2);
  const capped = appLoop();
  capped.context.visual.lowPower = true; capped.context.visual.qualityTier = 2; capped.state.mode = 'demo';
  for (let frame = 1; frame <= 600; frame++) capped.tick(frame * 1000 / 60);
  assert.equal(capped.rendered.length, 300);
  assert.ok(capped.rendered.every(frame => frame.dt >= FRAME_INTERVAL_MS / 1000));
  const idle = appLoop();
  for (let now = 16; now < 10000; now += 16) idle.tick(now);
  assert.equal(idle.context.visual.qualityTier, 0);
  assert.equal(runInNewContext('adaptiveQuality.ema', idle.context), null);
  const active = appLoop();
  active.state.mode = 'demo';
  for (let now = 40; now < 6000; now += 40) active.tick(now);
  assert.equal(active.context.visual.qualityTier, 2);
});

test('Mini caps frames at 29 ms, re-registers rAF and accumulates dt with the existing cap', () => {
  const rendered = [], scheduled = [], listeners = {};
  let samples = 0;
  const context = {
    performance: { now: () => 0 }, FRAME_INTERVAL_MS, smoothValue,
    document: { hidden: false, addEventListener: (name, callback) => { listeners[name] = callback; } },
    requestAnimationFrame: callback => scheduled.push(callback),
    audio: { sample: () => { samples++; return { rms: 0, bands: new Float32Array(96) }; } },
    scene: { render: value => rendered.push(value) }, motion: true,
  };
  const start = miniSource.indexOf('let previous = performance.now()');
  const end = miniSource.indexOf('\nrequestAnimationFrame(frame);', start);
  runInNewContext(miniSource.slice(start, end) + '\nthis.tick = frame;', context);
  for (const now of [16, 32, 33, 49, 65, 66, 1000]) context.tick(now);
  assert.deepEqual(rendered.map(value => value.dt), [0.032, 0.033, 0.08]);
  assert.deepEqual(rendered.map(value => value.time), [0.032, 0.065, 0.14500000000000002]);
  assert.equal(scheduled.length, 7);
  context.document.hidden = true;
  listeners.visibilitychange(); context.tick(10000);
  assert.equal(samples, 3); assert.equal(rendered.length, 3);
  context.performance.now = () => 10000;
  context.document.hidden = false;
  listeners.visibilitychange(); context.tick(10016); context.tick(10032);
  assert.equal(rendered.at(-1).dt, 0.032);
  assert.equal(samples, 4);
});

test('Active cap does not drop frames on displays slightly above 60Hz', () => {
  for (const hz of [60.5, 61]) {
    const step = 1000 / hz;
    let previous = 0, cadence = 0, skipped = 0;
    for (let k = 1; k <= hz * 10; k++) {
      const now = k * step;
      if (shouldSkipFrame(now, previous, null, ACTIVE_FRAME_INTERVAL_MS, cadence)) { skipped++; continue; }
      cadence = nextActiveFrameTime(now, cadence); previous = now;
    }
    assert.equal(skipped, 0, `${hz}Hz`);
  }
});

test('A single long stall never steps quality down', () => {
  for (const stall of [800, 1500, 5000]) {
    let state = null, now = 0;
    for (let i = 0; i < 120; i++) state = nextAdaptiveQuality(state, now += 1000 / 60);
    state = nextAdaptiveQuality(state, now += stall);
    for (let i = 0; i < 600; i++) state = nextAdaptiveQuality(state, now += 1000 / 60);
    assert.equal(state.tier, 0, `${stall}ms stall`);
  }
  let state = null, now = 0;
  for (let i = 0; i < 300; i++) state = nextAdaptiveQuality(state, now += 40);
  assert.ok(state.tier >= 1);
});
