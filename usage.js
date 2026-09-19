export function usageWindows(payload, now = Date.now()) {
  if (!payload || payload.source !== 'Codex account usage' || !Array.isArray(payload.windows)) return [];
  return payload.windows.filter(window => Number.isFinite(window.usedPercent) && Number.isFinite(window.windowDurationMins)).map(window => ({
    remaining: Math.max(0, Math.min(100, 100 - window.usedPercent)),
    label: window.windowDurationMins === 10080 ? 'Codex 주간' : `${Math.round(window.windowDurationMins / 60)}시간 한도`,
    needsRefresh: Number.isFinite(window.resetsAt) && window.resetsAt * 1000 <= now,
    resetsAt: window.resetsAt,
  }));
}

export function resetCountdown(resetsAt, now = Date.now()) {
  if (!Number.isFinite(resetsAt)) return '갱신 시각 없음';
  const seconds = Math.ceil((resetsAt * 1000 - now) / 1000);
  if (seconds <= 0) return '갱신 시각 도달 · 사용량 재조회 필요';
  const days = Math.floor(seconds / 86400), hours = Math.floor(seconds % 86400 / 3600), minutes = Math.floor(seconds % 3600 / 60), rest = seconds % 60;
  return `갱신까지 ${days ? `${days}일 ` : ''}${hours ? `${hours}시간 ` : ''}${minutes}분 ${String(rest).padStart(2, '0')}초`;
}
const countdownTimers = new WeakMap();
export async function renderUsage(container, note) {
  clearInterval(countdownTimers.get(container));
  try {
    const response = await fetch('/account/usage.json', { cache: 'no-store' });
    if (!response.ok) throw new Error();
    const payload = await response.json();
    const windows = usageWindows(payload);
    container.replaceChildren();
    if (!windows.length) throw new Error();
    const countdowns = [];
    for (const window of windows) {
      const row = document.createElement('div'); row.className = 'usage-row';
      const label = document.createElement('span'); label.textContent = window.label;
      const value = document.createElement('strong'); value.textContent = `${window.remaining}% 남음`;
      const track = document.createElement('div'); track.className = 'usage-track';
      track.setAttribute('role', 'meter'); track.setAttribute('aria-label', `${window.label} 마지막 조회 잔여량`); track.setAttribute('aria-valuenow', window.remaining); track.setAttribute('aria-valuemin', 0); track.setAttribute('aria-valuemax', 100);
      const fill = document.createElement('i'); fill.style.width = `${window.remaining}%`; if (window.remaining <= 10) fill.className = 'low';
      const countdown = document.createElement('span'); countdown.className = 'usage-countdown';
      countdowns.push({ element: countdown, resetsAt: window.resetsAt });
      track.append(fill); row.append(label, value, track, countdown); container.append(row);
    }
    const update = () => countdowns.forEach(item => { item.element.textContent = resetCountdown(item.resetsAt); });
    update(); countdownTimers.set(container, setInterval(update, 1000));
    const queried = new Date(payload.queriedAt);
    const freshness = payload.refreshError ? '자동 조회 실패' : payload.automatic ? Date.now() - queried.getTime() > 150000 ? '자동 조회 지연' : '1분 자동 조회' : '수동 조회값';
    note.textContent = Number.isFinite(queried.getTime()) ? `조회 ${queried.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit', hour12: true })} · ${freshness}${windows.some(window => window.needsRefresh) ? ' · 재조회 필요' : ''}` : '조회 시각 없음';
  } catch { container.replaceChildren(); note.textContent = '사용량 조회값 없음'; }
}
