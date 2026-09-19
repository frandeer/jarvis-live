import test from 'node:test';
import assert from 'node:assert/strict';
import { usageSnapshot } from '../scripts/read-usage.mjs';

test('Account refresh exposes limits but strips account identifiers and credits', () => {
  const result = usageSnapshot({ accountId: 'private', rateLimitsByLimitId: { codex: { primary: { usedPercent: 97, windowDurationMins: 10080, resetsAt: 1800000000 }, credits: { balance: 'private' } } } });
  assert.equal(result.windows[0].usedPercent, 97);
  assert.equal(result.automatic, true);
  assert.equal(result.intervalSeconds, 60);
  assert.equal(result.accountId, undefined);
  assert.equal(result.credits, undefined);
  assert.throws(() => usageSnapshot({}), /조회/);
});
