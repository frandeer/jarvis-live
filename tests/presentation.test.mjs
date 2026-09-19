import test from 'node:test';
import assert from 'node:assert/strict';
import { taskIcon, clockParts, microphoneMeter } from '../presentation.js';
import { usageWindows, resetCountdown } from '../usage.js';

test('Icons use explicit activity metadata, not guessed speech content', () => {
  assert.equal(taskIcon({ kind: 'listening' }, null), 'mic');
  assert.equal(taskIcon({ kind: 'working' }, { status: 'working', keyword: '코드 수정 중' }), 'code-2');
  assert.equal(taskIcon({ kind: 'review' }, { status: 'review', keyword: '화면 검증 중' }), 'shield-check');
  assert.equal(taskIcon({ kind: 'complete' }, { status: 'complete', keyword: '완료' }), 'circle-check');
});
test('Clock includes seconds', () => {
  const parts = clockParts(new Date('2026-09-19T01:02:03Z'));
  assert.match(parts.time, /(오전|오후) \d{1,2}:\d{2}:03/);
  assert.match(parts.date, /2026/);
});
test('Microphone meter makes quiet real input visible but never animates silence', () => {
  assert.equal(microphoneMeter(0), 0);
  assert.equal(microphoneMeter(NaN), 0);
  assert.ok(microphoneMeter(0.001) > 0.2);
  assert.ok(microphoneMeter(0.004) > microphoneMeter(0.001));
  assert.equal(microphoneMeter(0.5), 1);
});
test('Reset countdown advances, includes seconds, and never invents reset usage', () => {
  assert.equal(resetCountdown(3665, 0), '갱신까지 1시간 1분 05초');
  assert.equal(resetCountdown(3665, 1000), '갱신까지 1시간 1분 04초');
  assert.match(resetCountdown(3665, 3665000), /재조회 필요/);
  assert.equal(resetCountdown(null), '갱신 시각 없음');
});
test('Usage reports remaining, clamps bounds, and marks reset snapshots stale', () => {
  const base = { source: 'Codex account usage', windows: [{ usedPercent: 94, windowDurationMins: 10080, resetsAt: 100 }] };
  assert.equal(usageWindows(base, 0)[0].remaining, 6);
  assert.equal(usageWindows(base, 101000)[0].needsRefresh, true);
  assert.deepEqual(usageWindows({ source: 'ChatGPT guessed', windows: base.windows }), []);
  assert.equal(usageWindows({ ...base, windows: [{ usedPercent: 150, windowDurationMins: 300 }] })[0].remaining, 0);
});
