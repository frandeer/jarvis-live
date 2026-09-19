export const RESUME_KEY = 'aion-capture-resume';
export function resumeCandidate(value, now = Date.now()) {
  if (!value || typeof value.captureId !== 'string' || !value.captureId || !Number.isFinite(value.pausedAt)) return null;
  const age = now - value.pausedAt;
  return age >= 0 && age < 10000 ? value : null;
}
export function readResume(storage) {
  try { return resumeCandidate(JSON.parse(storage.getItem(RESUME_KEY))); } catch { return null; }
}
export function clearResume(storage) { try { storage.removeItem(RESUME_KEY); } catch {} }
export function saveResume(storage, captureId) {
  try { storage.setItem(RESUME_KEY, JSON.stringify({ captureId, pausedAt: Date.now() })); } catch {}
}
