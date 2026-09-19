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

export class ActivityFeed {
  constructor(onChange) { this.onChange = onChange; this.current = null; this.latest = null; this.seen = new Set(); this.pending = false; }
  async poll() {
    if (this.pending) return;
    this.pending = true;
    try {
      const response = await fetch('/activity/feed.json', { cache: 'no-store' });
      const payload = response.ok ? await response.json() : { events: [] };
      const events = Array.isArray(payload.events) ? payload.events.slice(-20).filter(event => validActivity(event, event.updatedAt) && event.updatedAt <= Date.now() + 5000) : [];
      this.current = validActivity(events.at(-1));
      this.latest = events.at(-1) || this.latest;
      for (const event of events) {
        if (!this.seen.has(event.id)) { this.seen.add(event.id); this.onChange(event); }
      }
      if (this.seen.size > 200) this.seen = new Set(events.map(event => event.id));
    } catch { this.current = null; }
    finally { this.pending = false; }
  }
  value() { return validActivity(this.current); }
}
