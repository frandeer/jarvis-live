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

export function nextAdaptiveQuality(state, now, { active = true, visible = true, tier = 0 } = {}) {
  const qualityTier = Math.max(state?.tier ?? 0, tier);
  const reset = { tier: qualityTier, previous: null, ema: null, slowSince: null, warmupUntil: null };
  if (!active || !visible || !Number.isFinite(now)) return reset;
  if (state?.previous == null || now <= state.previous) return { ...reset, previous: now, warmupUntil: now + 500 };
  if (now < state.warmupUntil) return { ...reset, previous: now, warmupUntil: state.warmupUntil };
  const interval = now - state.previous;
  // A single stall (GC, window drag, shader compile) is not sustained slowness: restart the warmup.
  if (interval > 250) return { ...reset, previous: now, warmupUntil: now + 500 };
  const ema = state.ema === null ? interval : state.ema + (interval - state.ema) * (1 - Math.exp(-interval / 500));
  const slowSince = ema > 28 ? state.slowSince ?? now : null;
  if (slowSince !== null && now - slowSince >= 2000 && qualityTier < 2) {
    return { ...reset, tier: qualityTier + 1, previous: now, warmupUntil: now + 500 };
  }
  return { tier: qualityTier, previous: now, ema, slowSince, warmupUntil: state.warmupUntil };
}
