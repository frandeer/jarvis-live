import { sameActivity } from './activity.js';

export function renderTaskHistory(container, events, previousLatest) {
  const latest = events[0];
  const changedLatest = !!previousLatest && !!latest && !sameActivity(previousLatest, latest);
  const items = events.slice(1).filter(event => !sameActivity(event, latest)).map(event => {
    const item = container.ownerDocument.createElement('li');
    item.dataset.status = event.status;
    if (changedLatest && sameActivity(event, previousLatest)) item.dataset.entering = 'true';
    const time = container.ownerDocument.createElement('time');
    time.dateTime = new Date(event.updatedAt).toISOString();
    time.textContent = new Date(event.updatedAt).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit', hour12: true });
    const title = container.ownerDocument.createElement('strong'); title.textContent = event.keyword;
    const detail = container.ownerDocument.createElement('p'); detail.textContent = event.detail;
    item.append(time, title, detail);
    return item;
  });
  container.replaceChildren(...items);
  if (changedLatest) container.scrollTop = 0;
}

export function taskIcon(caption, activity) {
  if (caption.kind === 'listening') return 'mic';
  if (caption.kind === 'speaking' || caption.kind === 'duplex' || caption.kind === 'demo') return 'audio-lines';
  if (!activity) return caption.kind === 'waiting' ? 'loader-circle' : 'aperture';
  if (activity.status === 'complete') return 'circle-check';
  if (activity.status === 'error') return 'triangle-alert';
  if (activity.status === 'waiting') return 'clock-3';
  const text = activity.keyword;
  if (/검증|테스트|확인/.test(text)) return 'shield-check';
  if (/코드|구현|수정/.test(text)) return 'code-2';
  if (/실행|시작/.test(text)) return 'terminal';
  if (/연결|음성|입력/.test(text)) return 'radio';
  if (/화면|디자인|로고|표시/.test(text)) return 'panels-top-left';
  return 'cpu';
}

export function clockParts(date = new Date()) {
  return {
    date: new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).format(date),
    time: new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }).format(date),
  };
}

export function microphoneMeter(rms) {
  if (!Number.isFinite(rms) || rms <= 0.0001) return 0;
  return Math.max(0, Math.min(1, (20 * Math.log10(rms) + 70) / 45));
}

export class TextTyper {
  constructor(element, reducedMotion) { this.element = element; this.reducedMotion = reducedMotion; this.text = null; this.animation = null; }
  show(text, animate = true) {
    if (this.text === text) return;
    this.text = text;
    cancelAnimationFrame(this.animation);
    this.element.setAttribute('aria-label', text);
    if (!animate || this.reducedMotion() || !text) { this.element.textContent = text; this.element.classList.remove('typing'); return; }
    const chars = typeof Intl.Segmenter === 'function' ? Array.from(new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(text), item => item.segment) : Array.from(text);
    const start = performance.now(), duration = Math.min(1100, Math.max(220, chars.length * 18));
    this.element.classList.add('typing');
    const tick = now => {
      const count = Math.min(chars.length, Math.max(1, Math.ceil((now - start) / duration * chars.length)));
      this.element.textContent = chars.slice(0, count).join('');
      if (count < chars.length) this.animation = requestAnimationFrame(tick);
      else this.element.classList.remove('typing');
    };
    this.animation = requestAnimationFrame(tick);
  }
}
