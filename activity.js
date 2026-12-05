export function validActivity(value, now = Date.now()) {
  if (!value || value.schemaVersion !== 1 || value.source !== 'aion-local-task') return null;
  if (!['working', 'review', 'waiting', 'complete', 'error'].includes(value.status)) return null;
  if (!Number.isFinite(value.updatedAt) || !Number.isFinite(value.expiresAt) || value.expiresAt <= now || value.updatedAt > now + 5000 || value.expiresAt - value.updatedAt > 300000) return null;
  if (typeof value.keyword !== 'string' || !value.keyword.trim() || value.keyword.length > 40 || typeof value.detail !== 'string' || value.detail.length > 240) return null;
  return value;
}

export function mixLevels(first, second) {
  return {
    rms: Math.max(first.rms, second.rms),
    bands: Float32Array.from({ length: 96 }, (_, index) => Math.max(first.bands[index] || 0, second.bands[index] || 0)),
  };
}

export function coreCaption({ demo, micActive, appActive, micLevel, appLevel, requesting, activity }) {
  if (demo) return { eyebrow: 'DEMO', text: '데모 신호', kind: 'demo' };
  if (micLevel > 0.07 && appLevel > 0.07) return { eyebrow: 'DUPLEX', text: '양쪽 음성 감지', kind: 'duplex' };
  if (micLevel > 0.07) return { eyebrow: 'MIC INPUT', text: '마이크 입력 감지', kind: 'listening' };
  if (appLevel > 0.07) return { eyebrow: 'APP AUDIO', text: '응답 소리 감지', kind: 'speaking' };
  if (activity) return { eyebrow: 'TASK UPDATE', text: activity.keyword, kind: activity.status };
  if (requesting) return { eyebrow: 'CONNECTING', text: '연결 중', kind: 'waiting' };
  if (micActive || appActive) return { eyebrow: 'READY', text: '대기 중', kind: 'ready' };
  return { eyebrow: 'JARVIS', text: '연결 대기', kind: 'idle' };
}

export function sameActivity(first, second) {
  if (!first || !second) return false;
  if (first.id || second.id) return !!first.id && first.id === second.id;
  return first.updatedAt === second.updatedAt && first.status === second.status
    && first.keyword === second.keyword && first.detail === second.detail;
}

export class ActivityFeed {
  constructor(onChange) { this.onChange = onChange; this.current = null; this.latest = null; this.snapshot = null; this.pending = false; }
  async poll() {
    if (this.pending) return;
    this.pending = true;
    try {
      const response = await fetch('/activity/feed.json', { cache: 'no-store' });
      if (!response.ok) throw new Error('Activity feed unavailable');
      const payload = await response.json();
      const events = Array.isArray(payload.events) ? payload.events
        .map((event, index) => ({ event, index }))
        .filter(({ event }) => validActivity(event, event?.updatedAt) && event.updatedAt <= Date.now() + 5000)
        .sort((first, second) => second.event.updatedAt - first.event.updatedAt || second.index - first.index)
        .slice(0, 20).map(({ event }) => event) : [];
      const previousLatest = this.latest;
      this.current = validActivity(events[0]);
      this.latest = events[0] || null;
      const snapshot = JSON.stringify(events);
      if (snapshot !== this.snapshot) {
        this.snapshot = snapshot;
        this.onChange(events, previousLatest);
      }
    } catch { this.current = null; }
    finally { this.pending = false; }
  }
  value() { return validActivity(this.current); }
}
