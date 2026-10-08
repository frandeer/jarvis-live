export const IDLE_LEVEL_THRESHOLD = 0.01;
export const IDLE_DELAY_MS = 2000;
// 29ms, not 33: at 60Hz vsync jitter can leave two frames under 33ms, skipping three and dropping to 20fps.
export const FRAME_INTERVAL_MS = 29;
export const ACTIVE_FRAME_INTERVAL_MS = 15;

export function nextQuietSince(now, level, transitioning, changed, quietSince) {
  if (!Number.isFinite(level) || level >= IDLE_LEVEL_THRESHOLD || transitioning || changed) return null;
  return quietSince ?? now;
}

export function shouldSkipIdleFrame(now, previous, quietSince) {
  return isIdleThrottled(now, quietSince) && now - previous < FRAME_INTERVAL_MS;
}

export function isIdleThrottled(now, quietSince) {
  return quietSince !== null && now - quietSince >= IDLE_DELAY_MS;
}

export function shouldSkipFrame(now, previous, quietSince, minInterval = ACTIVE_FRAME_INTERVAL_MS, activePrevious = previous) {
  return isIdleThrottled(now, quietSince) ? now - previous < FRAME_INTERVAL_MS : now - activePrevious < minInterval;
}

export function nextActiveFrameTime(now, previous, interval = 1000 / 60) {
  // Carry cadence across vsyncs: a fixed 15ms gap alone drops 144Hz screens to 48fps.
  // Never schedule ahead of the real frame, or 60.5-61Hz screens drop a frame every second or two.
  return now - previous >= interval * 2 ? now : Math.min(now, previous + interval);
}

export function createRefreshTiming() {
  const state = { samples: new Float64Array(60), scratch: new Float64Array(60), count: 0, cursor: 0, interval: null, capped: true };
  return resetRefreshTiming(state);
}

// Drops only the pending delta; learned samples and the cap decision survive visibility changes.
export function resetRefreshTiming(state) {
  state.previous = null; state.warmup = 2;
  return state;
}

export function updateRefreshTiming(state, now) {
  if (!Number.isFinite(now) || state.previous === null || now <= state.previous) {
    resetRefreshTiming(state); state.previous = Number.isFinite(now) ? now : null;
    return state;
  }
  const delta = now - state.previous;
  state.previous = now;
  if (state.warmup > 0) { state.warmup--; return state; }
  if (delta > 50) return state;
  state.samples[state.cursor] = delta;
  state.cursor = (state.cursor + 1) % state.samples.length;
  state.count = Math.min(state.count + 1, state.samples.length);
  if (state.count < 30) return state;
  for (let i = 0; i < state.count; i++) {
    const value = state.samples[i];
    let j = i;
    while (j > 0 && state.scratch[j - 1] > value) {
      state.scratch[j] = state.scratch[j - 1]; j--;
    }
    state.scratch[j] = value;
  }
  // Render cost only lengthens deltas, so the vsync is the shortest common cluster, not the median.
  const low = state.scratch[Math.floor((state.count - 1) * 0.1)];
  let end = 0;
  while (end < state.count && state.scratch[end] <= low * 1.4) end++;
  state.interval = state.scratch[end >> 1];
  const hz = 1000 / state.interval;
  if (state.capped ? hz <= 102 : hz >= 108) state.capped = !state.capped;
  return state;
}

export function resetAdaptiveQuality(state, tier = state?.tier ?? 0) {
  // An unfinished probe tier must never become the new baseline.
  return { tier: state?.probe ? state.probe.tier : tier, previous: null, ema: null, slowSince: null, warmupUntil: null, probe: null, locked: false };
}

export function nextAdaptiveQuality(state, now, { active = true, visible = true, tier = 0 } = {}) {
  const qualityTier = Math.max(state?.tier ?? 0, tier);
  const probe = state?.probe ?? null;
  const reset = { tier: qualityTier, previous: null, ema: null, slowSince: null, warmupUntil: null,
    probe: probe ? { ...probe, since: null } : null, locked: state?.locked ?? false };
  if (reset.locked || !active || !visible || !Number.isFinite(now)) return reset;
  if (state?.previous == null || now <= state.previous) return { ...reset, previous: now, warmupUntil: now + 500 };
  const interval = now - state.previous;
  // A single stall (GC, window drag, shader compile) is not sustained slowness: restart the warmup.
  if (interval > 250) return { ...reset, previous: now, warmupUntil: now + 500 };
  if (now < state.warmupUntil) return { ...reset, previous: now, warmupUntil: state.warmupUntil };
  const ema = state.ema === null ? interval : state.ema + (interval - state.ema) * (1 - Math.exp(-interval / 500));
  if (probe) {
    const since = probe.since ?? now;
    if (now - since >= 2000) {
      // Resolution cannot help a browser cap or a non-render bottleneck; undo that probe once.
      if (ema > probe.ema * 0.85) return { ...reset, tier: probe.tier, probe: null, locked: true };
      return { ...reset, previous: now, ema, warmupUntil: state.warmupUntil, probe: null };
    }
    return { ...reset, previous: now, ema, warmupUntil: state.warmupUntil, probe: { ...probe, since } };
  }
  const slowSince = ema > 28 ? state.slowSince ?? now : null;
  if (slowSince !== null && now - slowSince >= 2000 && qualityTier < 2) {
    return { ...reset, tier: qualityTier + 1, previous: now, warmupUntil: now + 500,
      probe: { tier: qualityTier, ema, since: null } };
  }
  return { ...reset, previous: now, ema, slowSince, warmupUntil: state.warmupUntil };
}
