export const IDLE_LEVEL_THRESHOLD = 0.01;
export const IDLE_DELAY_MS = 2000;
// 29ms, not 33: at 60Hz vsync jitter can leave two frames under 33ms, skipping three and dropping to 20fps.
export const FRAME_INTERVAL_MS = 29;

export function nextQuietSince(now, level, transitioning, changed, quietSince) {
  if (!Number.isFinite(level) || level >= IDLE_LEVEL_THRESHOLD || transitioning || changed) return null;
  return quietSince ?? now;
}

export function shouldSkipIdleFrame(now, previous, quietSince) {
  return quietSince !== null && now - quietSince >= IDLE_DELAY_MS && now - previous < FRAME_INTERVAL_MS;
}
