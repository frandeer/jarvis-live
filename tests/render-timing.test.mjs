import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { nextQuietSince, shouldSkipIdleFrame, shouldSkipFrame, nextActiveFrameTime, createRefreshTiming, resetRefreshTiming, updateRefreshTiming, nextAdaptiveQuality, resetAdaptiveQuality, isIdleThrottled, IDLE_LEVEL_THRESHOLD, ACTIVE_FRAME_INTERVAL_MS, FRAME_INTERVAL_MS } from '../render-timing.js';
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
  for (const hz of [60, 60.5, 61, 120, 144]) {
    let previous = 0, activePrevious = 0;
    const frames = [];
    for (let frame = 1; frame <= hz * 10; frame++) {
      const now = frame * 1000 / hz;
      if (shouldSkipFrame(now, previous, null, ACTIVE_FRAME_INTERVAL_MS, activePrevious)) continue;
      frames.push(frame); previous = now;
      activePrevious = nextActiveFrameTime(now, activePrevious);
    }
    if (hz < 100) assert.equal(frames.length, Math.floor(hz * 10), `${hz}Hz`);
    else assert.ok(frames.length >= 599 && frames.length <= 620, `${hz}Hz: ${frames.length} frames`);
    if (hz === 144) assert.ok(frames.slice(1).every((frame, i) => [2, 3].includes(frame - frames[i])));
  }
  assert.equal(nextActiveFrameTime(10000, 0), 10000);
});

test('Refresh estimation reads the vsync from raw deltas and ignores warmup, stalls and hidden gaps', () => {
  for (const hz of [59.94, 60, 72, 75, 90, 100, 120, 144, 165, 240]) {
    const timing = createRefreshTiming();
    let now = 0;
    for (let frame = 0; frame <= 300; frame++) {
      updateRefreshTiming(timing, now += 1000 / hz);
      if (timing.count < 30) assert.equal(timing.capped, true, `${hz}Hz undecided`);
      assert.ok(timing.count <= 60);
    }
    assert.ok(Math.abs(timing.interval - 1000 / hz) < 0.001, `${hz}Hz`);
    assert.equal(timing.capped, hz > 100, `${hz}Hz`);
    const before = timing.samples.slice(), cursor = timing.cursor;
    updateRefreshTiming(timing, now += 200);
    resetRefreshTiming(timing);
    for (const gap of [10000, 1000 / hz, 1000 / hz]) updateRefreshTiming(timing, now += gap);
    assert.deepEqual(timing.samples, before);
    assert.equal(timing.cursor, cursor);
    assert.equal(timing.capped, hz > 100, `${hz}Hz kept across visibility`);
  }
});

test('Render cost lengthening most deltas never hides a high-refresh vsync', () => {
  for (const [hz, long] of [[120, 1], [144, 2], [165, 2], [240, 3], [240, 4]]) {
    const timing = createRefreshTiming(), period = 1000 / hz;
    let now = 0;
    // Only one delta in six is a single vsync; the rest are stretched by rendering.
    for (let frame = 0; frame < 600; frame++) updateRefreshTiming(timing, now += frame % 6 ? (long + 1) * period : period);
    assert.ok(Math.abs(timing.interval - period) < 0.001, `${hz}Hz x${long + 1}`);
    assert.equal(timing.capped, true);
  }
});

test('Refresh hysteresis holds between 102 and 108Hz with jittered deltas', () => {
  for (const capped of [true, false]) {
    const timing = createRefreshTiming();
    let now = 0, frame = 0;
    const feed = (hz, jitter = 0) => {
      for (let i = 0; i < 120; i++, frame++) updateRefreshTiming(timing, now += 1000 / hz + Math.sin(frame * 1.7) * jitter);
    };
    feed(capped ? 144 : 60);
    assert.equal(timing.capped, capped);
    for (const hz of [103, 107, 105, 103.5]) {
      feed(hz);
      assert.equal(timing.capped, capped, `${hz}Hz from ${capped}`);
    }
    feed(capped ? 100 : 110, 0.5);
    assert.equal(timing.capped, !capped);
  }
});

// The next callback is the first vsync after the callback finishes; rendered frames cost `cost` ms.
function simulateVsync({ hzAt, cost, seconds = 15, loudAt = 5000, jitter = 0, tick, at = {} }) {
  const frames = [];
  let vsync = 0, index = 0, now = 0;
  while (now < seconds * 1000) {
    for (const time in at) if (now >= +time) { at[time](now); delete at[time]; }
    const rendered = tick(now, now >= loudAt);
    if (rendered) frames.push(now);
    const finished = now + (rendered ? cost : 0.2);
    do { vsync += 1000 / hzAt(vsync); index++; } while (vsync <= finished);
    now = vsync + Math.sin(index * 1.7) * jitter;
  }
  return frames;
}

function frameStats(frames, from, to, period) {
  const window = frames.filter(time => time >= from && time < to), gaps = new Set();
  for (let i = 1; i < window.length; i++) gaps.add(Math.round((window[i] - window[i - 1]) / period));
  return { fps: (window.length - 1) / ((window.at(-1) - window[0]) / 1000), gaps: [...gaps].sort() };
}

// Reference: the always-on cap from c1da96e.
function headTick() {
  let previous = 0, activePrevious = 0;
  return (now, active) => {
    if (!active) activePrevious = previous;
    if (shouldSkipFrame(now, previous, active ? null : -1e9, ACTIVE_FRAME_INTERVAL_MS, activePrevious)) return false;
    activePrevious = active ? nextActiveFrameTime(now, activePrevious) : now;
    previous = now;
    return true;
  };
}

test('Idle and lowPower time caps remain unchanged', () => {
  for (const now of [1999, 2000, 2028, 2029, 2100]) {
    if (isIdleThrottled(now, 0)) assert.equal(shouldSkipFrame(now, 2000, 0), shouldSkipIdleFrame(now, 2000, 0));
  }
  assert.equal(shouldSkipFrame(28, 0, null, FRAME_INTERVAL_MS), true);
  assert.equal(shouldSkipFrame(29, 0, null, FRAME_INTERVAL_MS), false);
  for (const hz of [60, 75, 120, 144, 240]) {
    let previous = 0;
    for (let frame = 1; frame <= hz * 10; frame++) {
      const now = 3000 + frame * 1000 / hz;
      assert.equal(shouldSkipFrame(now, previous, 0), now - previous < FRAME_INTERVAL_MS);
      if (!shouldSkipFrame(now, previous, 0)) previous = now;
    }
  }
});

test('Adaptive quality probes only after sustained slowness and keeps a GPU-bound improvement', () => {
  let quality = null;
  for (let now = 0; now <= 2400; now += 40) quality = nextAdaptiveQuality(quality, now);
  assert.equal(quality.tier, 0);
  for (let now = 2440; now <= 2600; now += 40) quality = nextAdaptiveQuality(quality, now);
  assert.equal(quality.tier, 1);
  assert.equal(quality.probe.tier, 0);
  assert.equal(quality.probe.ema, 40);
  for (let now = 2625; now <= 12000; now += 25) quality = nextAdaptiveQuality(quality, now, { tier: 0 });
  assert.equal(quality.tier, 1);
  assert.equal(quality.probe, null);
  assert.equal(quality.locked, false);
});

test('A browser-capped 30fps probe reverts once and stays locked without resizing', () => {
  let quality = null, probes = 0, reverts = 0;
  for (let frame = 0; frame <= 1950; frame++) {
    const previousTier = quality?.tier ?? 0;
    quality = nextAdaptiveQuality(quality, frame * 1000 / 30);
    if (quality.tier > previousTier) probes++;
    if (quality.tier < previousTier) reverts++;
    if (frame * 1000 / 30 > 5500) {
      assert.equal(quality.tier, 0);
      assert.equal(quality.locked, true);
    }
  }
  assert.equal(probes, 1);
  assert.equal(reverts, 1);
  for (const options of [{ active: false }, { visible: false }, {}]) {
    quality = nextAdaptiveQuality(quality, 100000, options);
    assert.equal(quality.locked, true);
    assert.equal(quality.tier, 0);
  }
});

test('Resetting drawing timing after a lock allows a GPU-bound 40 to 25ms improvement', () => {
  let quality = null, now = 0;
  while (now < 10000) quality = nextAdaptiveQuality(quality, now += 1000 / 30);
  assert.equal(quality.locked, true);
  quality = resetAdaptiveQuality(quality);
  assert.equal(quality.tier, 0);
  assert.equal(quality.locked, false);
  assert.equal(quality.ema, null);
  assert.equal(quality.probe, null);
  while (now < 20000) quality = nextAdaptiveQuality(quality, now += quality.tier === 0 ? 40 : 25);
  assert.equal(quality.tier, 1);
  assert.equal(quality.locked, false);
  assert.equal(quality.probe, null);
  quality = resetAdaptiveQuality(quality);
  assert.equal(quality.tier, 1);
  assert.equal(quality.ema, null);
  while (!quality.probe) quality = nextAdaptiveQuality(quality, now += 40);
  assert.equal(quality.tier, 2);
  quality = resetAdaptiveQuality(quality, 2);
  assert.equal(quality.tier, 1);
  assert.equal(quality.probe, null);
  assert.equal(quality.locked, false);
});

test('Successful probes allow another step; only failed probes can raise quality', () => {
  let quality = null, now = 0, steps = 0;
  while (now < 20000) {
    const previousTier = quality?.tier ?? 0;
    const interval = previousTier === 0 ? 50 : previousTier === 1 ? 35 : 20;
    quality = nextAdaptiveQuality(quality, now += interval, { tier: 0 });
    assert.ok(quality.tier >= previousTier);
    if (quality.tier > previousTier) steps++;
  }
  assert.equal(steps, 2);
  assert.equal(quality.tier, 2);
  assert.equal(quality.probe, null);
  assert.equal(quality.locked, false);
});

test('Idle, hidden time and single stalls restart probe measurement without losing its baseline', () => {
  for (const interruption of ['idle', 'hidden', 'stall']) {
    let quality = null, now = 0;
    while (now < 3400) quality = nextAdaptiveQuality(quality, now += 40);
    assert.equal(quality.tier, 1);
    assert.notEqual(quality.probe.since, null);
    const baseline = quality.probe.ema;
    const options = interruption === 'idle' ? { active: false } : interruption === 'hidden' ? { visible: false } : {};
    quality = nextAdaptiveQuality(quality, now += 5000, options);
    assert.equal(quality.ema, null);
    assert.equal(quality.probe.since, null);
    assert.equal(quality.probe.ema, baseline);
    const resumed = now;
    while (now < resumed + 2400) {
      quality = nextAdaptiveQuality(quality, now += 40);
      assert.equal(quality.tier, 1, interruption);
      assert.equal(quality.locked, false);
    }
    while (now < resumed + 2800) quality = nextAdaptiveQuality(quality, now += 40);
    assert.equal(quality.tier, 0);
    assert.equal(quality.locked, true);
  }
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
  const rendered = [], scheduled = [], qualityChanges = [], typing = new Set(), sampled = { mic: 0, app: 0 }, listeners = {}, windowListeners = {};
  let resized;
  const refreshed = { activity: 0, clock: 0, usage: 0 };
  const input = { mic: { rms: 0, bands: new Float32Array(96) }, app: { rms: 0, bands: new Float32Array(96) } };
  const state = { mode: 'idle', micEnabled: false, micPending: false, gain: 1.8, softness: 0.65, level: 0, micLevel: 0, micMeter: 0, appLevel: 0, bands: new Float32Array(96), motion: true };
  const context = {
    state, startingSession: false, renderRevision: 0, nextQuietSince, isIdleThrottled, shouldSkipFrame, nextActiveFrameTime, createRefreshTiming, resetRefreshTiming, updateRefreshTiming, nextAdaptiveQuality, resetAdaptiveQuality, ACTIVE_FRAME_INTERVAL_MS, FRAME_INTERVAL_MS, smoothValue, mixLevels,
    document: { hidden: false, addEventListener: (name, callback) => { listeners[name] = callback; } },
    window: { devicePixelRatio: 1, addEventListener: (name, callback) => { windowListeners[name] = callback; } },
    ResizeObserver: class { constructor(callback) { resized = callback; } observe() {} },
    wakeRendering: () => { context.renderRevision++; },
    pollActivity: () => refreshed.activity++, updateClock: () => refreshed.clock++, refreshUsage: () => refreshed.usage++,
    performance: { now: () => 0 }, requestAnimationFrame: callback => scheduled.push(callback),
    SILENT_SAMPLE: Object.freeze({ rms: 0, bands: new Float32Array(96) }),
    mic: { sample: () => { sampled.mic++; return input.mic; } }, appAudio: { sample: () => { sampled.app++; return input.app; } },
    microphoneMeter: () => 0,
    $: id => ({ classList: { contains: () => typing.has(id) } }),
    visual: { container: { clientWidth: 800, clientHeight: 600 }, qualityTier: 0, render: value => rendered.push(value), setQualityTier(tier) { qualityChanges.push(tier); this.qualityTier = tier; } },
  };
  const start = appSource.indexOf('let previous = performance.now()');
  const end = appSource.indexOf('\nrequestAnimationFrame(frame);', start);
  runInNewContext(appSource.slice(start, end) + '\nthis.tick = frame;', context);
  // Suppress unrelated HUD writes without altering frame timing or render decisions.
  const tick = now => { runInNewContext('uiElapsed = -100;', context); context.tick(now); };
  return { tick, context, state, input, rendered, scheduled, qualityChanges, typing, sampled, listeners, windowListeners, resized, refreshed };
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
    loop.tick(16); loop.tick(1990); loop.tick(2016);
    assert.equal(loop.rendered.length, 2);
    change(loop);
    loop.tick(2020);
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
  assert.equal(runInNewContext('refreshTiming.count', loop.context), 0);
});

function appTick(loop) {
  loop.activeCallbacks = 0;
  return (now, active) => {
    if (active) { loop.state.mode = 'app'; loop.input.app.rms = 0.2; loop.activeCallbacks++; }
    const before = loop.rendered.length;
    loop.tick(now);
    return loop.rendered.length !== before;
  };
}
const capped = loop => runInNewContext('refreshTiming.capped', loop.context);

test('App renders every vsync on 60-100Hz screens and holds about 60fps above them, loud from start or after idle', () => {
  for (const loudAt of [0, 5000]) {
    for (const hz of [59.94, 60, 60.5, 61, 72, 75, 90, 120, 144, 165, 240]) {
      for (const cost of [2, 5, 8, 9, 12]) {
        const loop = appLoop(), period = 1000 / hz, from = Math.max(loudAt, 3000);
        const result = frameStats(simulateVsync({ hzAt: () => hz, cost, loudAt, tick: appTick(loop) }), from, 15000, period);
        const head = frameStats(simulateVsync({ hzAt: () => hz, cost, loudAt, tick: headTick() }), from, 15000, period);
        const vsyncs = Math.ceil(cost / period - 1e-9), uncapped = 1000 / (vsyncs * period), label = `${hz}Hz ${cost}ms from ${loudAt}`;
        if (hz < 100) {
          assert.deepEqual(result.gaps, [vsyncs], label);
          assert.ok(Math.abs(result.fps - uncapped) < 0.2, label);
        } else {
          assert.ok(result.fps >= Math.min(55, uncapped - 0.2) && result.fps <= 66, `${label}: ${result.fps}fps`);
          assert.ok(result.fps >= head.fps - 0.2, `${label}: ${result.fps} < HEAD ${head.fps}`);
        }
        assert.equal(loop.sampled.app, loop.activeCallbacks);
      }
    }
  }
});

test('App cap survives visibility changes while loud and follows monitor refresh switches', () => {
  for (const cost of [2, 9]) {
    const loop = appLoop(), frames = simulateVsync({ hzAt: () => 144, cost, loudAt: 0, tick: appTick(loop), at: {
      6000: now => { loop.context.document.hidden = true; loop.listeners.visibilitychange(); },
      6100: now => { loop.context.performance.now = () => now; loop.context.document.hidden = false; loop.listeners.visibilitychange(); },
    } });
    assert.equal(capped(loop), true);
    const result = frameStats(frames, 6200, 15000, 1000 / 144);
    assert.ok(result.fps >= 55 && result.fps <= 66, `${cost}ms ${result.fps}fps`);
  }
  for (const [from, to] of [[60, 144], [144, 60], [75, 240], [240, 75]]) {
    for (const cost of [2, 5]) {
      const loop = appLoop();
      let reached = null;
      const at = {};
      for (let time = 10000; time < 20000; time += 10) at[time] = now => { if (reached === null && capped(loop) === to > 100) reached = now - 10000; };
      simulateVsync({ hzAt: time => time < 10000 ? from : to, cost, loudAt: 0, seconds: 20, tick: appTick(loop), at });
      assert.equal(capped(loop), to > 100);
      assert.ok(reached !== null && reached <= 2000, `${from}->${to}Hz ${cost}ms: ${reached}ms`);
    }
  }
});

test('Refresh gate never flaps with one millisecond of vsync jitter', () => {
  for (const hz of [60, 75, 100, 120, 144, 240]) {
    for (const cost of [2, 9]) {
      const loop = appLoop(), at = {};
      let flips = 0, last = true;
      for (let time = 0; time < 30000; time += 20) at[time] = () => { if (capped(loop) !== last) { flips++; last = !last; } };
      simulateVsync({ hzAt: () => hz, cost, loudAt: 0, seconds: 30, jitter: 1, tick: appTick(loop), at });
      assert.ok(flips <= 1, `${hz}Hz ${cost}ms: ${flips} flips`);
      if (hz <= 100) assert.equal(capped(loop), false);
    }
  }
});

test('Actual app loop samples input on every active rAF, including lowPower and capped skips', () => {
  for (const lowPower of [false, true]) {
    const loop = appLoop();
    loop.context.visual.lowPower = lowPower;
    const frames = simulateVsync({ hzAt: () => 240, cost: 9, tick: appTick(loop) });
    const result = frameStats(frames, 6000, 15000, 1000 / 240);
    assert.ok(Math.abs(runInNewContext('refreshTiming.interval', loop.context) - 1000 / 240) < 0.001);
    assert.equal(loop.sampled.app, loop.activeCallbacks);
    assert.ok(result.fps <= (lowPower ? 35 : 61));
  }
});

test('App applies both directions of a browser-capped quality probe and keeps the lock after visibility changes', () => {
  const loop = appLoop();
  loop.state.mode = 'demo';
  for (let frame = 1; frame <= 1950; frame++) loop.tick(frame * 1000 / 30);
  assert.deepEqual(loop.qualityChanges, [1, 0]);
  loop.context.document.hidden = true;
  loop.listeners.visibilitychange(); loop.tick(100000);
  loop.context.performance.now = () => 100000;
  loop.context.document.hidden = false;
  loop.listeners.visibilitychange();
  for (let frame = 1; frame <= 1800; frame++) loop.tick(100000 + frame * 1000 / 30);
  assert.deepEqual(loop.qualityChanges, [1, 0]);
  assert.equal(runInNewContext('adaptiveQuality.locked', loop.context), true);
});

test('App drawing size and DPR changes unlock adaptation without raising the current tier', () => {
  for (const change of ['window', 'container', 'dpr']) {
    const loop = appLoop();
    loop.state.mode = 'demo';
    let now = 0;
    while (now < 10000) loop.tick(now += 1000 / 30);
    assert.deepEqual(loop.qualityChanges, [1, 0]);
    loop.windowListeners.resize(); loop.resized();
    assert.equal(runInNewContext('adaptiveQuality.locked', loop.context), true);
    if (change === 'dpr') {
      loop.context.window.devicePixelRatio = 2;
      loop.tick(now += 40);
    } else {
      loop.context.visual.container.clientWidth = 1600;
      if (change === 'window') loop.windowListeners.resize(); else loop.resized();
    }
    assert.equal(runInNewContext('adaptiveQuality.locked', loop.context), false);
    assert.equal(runInNewContext('adaptiveQuality.ema', loop.context), null);
    assert.equal(runInNewContext('adaptiveQuality.probe', loop.context), null);
    assert.equal(loop.context.visual.qualityTier, 0);
    while (now < 20000) loop.tick(now += loop.context.visual.qualityTier === 0 ? 40 : 25);
    assert.deepEqual(loop.qualityChanges, [1, 0, 1]);
    assert.equal(runInNewContext('adaptiveQuality.locked', loop.context), false);
    loop.context.visual.container.clientHeight = 1200; loop.resized();
    assert.equal(runInNewContext('adaptiveQuality.tier', loop.context), 1);
    assert.equal(runInNewContext('adaptiveQuality.ema', loop.context), null);
    assert.equal(runInNewContext('adaptiveQuality.probe', loop.context), null);
    assert.deepEqual(loop.qualityChanges, [1, 0, 1]);
  }
});

test('App resize during a probe restores the probe baseline, unlocked, and can probe again', () => {
  for (const change of ['window', 'container', 'dpr']) {
    const loop = appLoop();
    loop.state.mode = 'demo';
    let now = 0;
    while (loop.qualityChanges.length === 0) loop.tick(now += 1000 / 30);
    assert.equal(runInNewContext('adaptiveQuality.probe.tier', loop.context), 0);
    while (now < 3500) loop.tick(now += 1000 / 30);
    if (change === 'dpr') { loop.context.window.devicePixelRatio = 2; loop.tick(now += 1000 / 30); }
    else { loop.context.visual.container.clientWidth = 1600; if (change === 'window') loop.windowListeners.resize(); else loop.resized(); }
    assert.equal(loop.context.visual.qualityTier, 0, change);
    assert.equal(runInNewContext('adaptiveQuality.tier', loop.context), 0);
    assert.equal(runInNewContext('adaptiveQuality.probe', loop.context), null);
    assert.equal(runInNewContext('adaptiveQuality.locked', loop.context), false);
    while (now < 15000) loop.tick(now += 1000 / 30);
    assert.deepEqual(loop.qualityChanges, [1, 0, 1, 0], change);
    assert.equal(runInNewContext('adaptiveQuality.locked', loop.context), true);
    assert.equal(loop.context.visual.qualityTier, 0);
  }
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
  // Constant slowness no longer cascades down: an unhelpful probe must be reverted.
  assert.equal(active.context.visual.qualityTier, 0);
  assert.equal(runInNewContext('adaptiveQuality.locked', active.context), true);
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

test('A single long stall never steps quality down', () => {
  for (const stall of [800, 1500, 5000]) {
    let state = null, now = 0;
    for (let i = 0; i < 120; i++) state = nextAdaptiveQuality(state, now += 1000 / 60);
    state = nextAdaptiveQuality(state, now += stall);
    for (let i = 0; i < 600; i++) state = nextAdaptiveQuality(state, now += 1000 / 60);
    assert.equal(state.tier, 0, `${stall}ms stall`);
  }
  let state = null, now = 0;
  for (let i = 0; i < 70; i++) state = nextAdaptiveQuality(state, now += 40);
  assert.equal(state.tier, 1);
});
