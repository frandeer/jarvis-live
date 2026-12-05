import test from 'node:test';
import assert from 'node:assert/strict';
import { taskIcon, clockParts, microphoneMeter, renderTaskHistory } from '../presentation.js';
import { usageWindows, resetCountdown } from '../usage.js';

test('Task history excludes the current record and animates the previous one only on a new record', () => {
  const document = { createElement: tag => ({ tag, dataset: {}, children: [], append(...children) { this.children.push(...children); } }) };
  const container = { ownerDocument: document, scrollTop: 30, replaceChildren(...children) { this.children = children; } };
  const base = { status: 'working', detail: '기록 설명', updatedAt: Date.now() };
  const older = { ...base, id: 'older', keyword: '이전 작업' };
  const current = { ...base, id: 'current', keyword: '현재 작업' };
  const sameTitle = { ...base, id: 'distinct', keyword: '현재 작업' };
  renderTaskHistory(container, [current, older], null);
  assert.deepEqual(container.children.map(item => item.children[1].textContent), ['이전 작업']);
  assert.equal(container.children[0].dataset.entering, undefined);
  renderTaskHistory(container, [sameTitle, current, { ...sameTitle, status: 'complete' }, older], current);
  assert.deepEqual(container.children.map(item => item.children[1].textContent), ['현재 작업', '이전 작업']);
  assert.equal(container.children[0].dataset.entering, 'true');
  assert.equal(container.scrollTop, 0);
  container.scrollTop = 30;
  renderTaskHistory(container, [{ ...sameTitle, status: 'complete' }, current, older], sameTitle);
  assert.equal(container.children[0].dataset.entering, undefined);
  assert.equal(container.scrollTop, 30);
  assert.match(container.children[0].children[0].dateTime, /^\d{4}-/);
});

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
