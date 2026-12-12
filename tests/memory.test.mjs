import test from 'node:test';
import assert from 'node:assert/strict';
import { createMacStatus } from '../mac.mjs';

const vmStat = ({ pageSize = 16384, anonymous = 600, purgeable = 20, wired = 100, compressor = 80, extra = '' } = {}) => `Mach Virtual Memory Statistics: (page size of ${pageSize} bytes)
Pages free:                      100.
Pages active:                    400.
Pages inactive:                  350.
Pages speculative:                50.
Pages wired down:                ${wired}.
Pages purgeable:                 ${purgeable}.
File-backed pages:               200.
Anonymous pages:                 ${anonymous}.
Pages stored in compressor:      500.
Pages occupied by compressor:    ${compressor}.
${extra}`;
const core = { times: { user: 100, nice: 0, sys: 0, idle: 100, irq: 0 } };
const macStatus = (options = {}) => createMacStatus({
  platform: 'darwin', readCpus: () => [core], readTotal: () => 1000 * 16384, readUptime: () => 60, ...options,
});

test('macOS memory excludes file cache and purgeable pages and uses compressed physical bytes', async () => {
  const output = vmStat({ extra: 'Pages tag-storage holding tags: 100.\nBytes of compressed tags: 999999.\n' });
  const status = macStatus({ readVm: async () => output });
  const result = await status();
  assert.deepEqual(result, { cpu: null, memory: 76, memoryUsed: 760 * 16384, memoryTotal: 1000 * 16384, uptime: 60 });
});

test('accepts Intel page sizes, rounds percentage to one decimal, and supports older vm_stat output', async () => {
  const output = vmStat({ pageSize: 4096, anonymous: 601 }).replace(/^Anonymous pages:.*\n/m, '');
  const status = macStatus({ readTotal: () => 999 * 4096, readVm: async () => output });
  // 400 active + 350 inactive + 50 speculative - 200 file-backed = 600 anonymous pages.
  const result = await status();
  assert.equal(result.memoryUsed, 760 * 4096);
  assert.equal(result.memoryTotal, 999 * 4096);
  assert.equal(result.memory, 76.1);
});

test('memory queries coalesce in flight, expire after one second and do not suppress fresh CPU samples', async () => {
  let time = 0, calls = 0, resolveFirst, cpuReads = 0;
  const status = macStatus({
    now: () => time,
    readCpus: () => [{ times: { ...core.times, user: core.times.user + cpuReads++ * 10 } }],
    readVm: () => {
      calls++;
      if (calls === 1) return new Promise(resolve => { resolveFirst = resolve; });
      return Promise.resolve(vmStat({ anonymous: 500 }));
    },
  });
  const first = status(), concurrent = status();
  await Promise.resolve();
  assert.equal(calls, 1);
  resolveFirst(vmStat());
  const [a, b] = await Promise.all([first, concurrent]);
  assert.equal(a.memoryUsed, b.memoryUsed);
  assert.equal(a.cpu, null);
  assert.equal(b.cpu, null);
  assert.equal(cpuReads, 1);
  time = 600;
  const cached = await status();
  assert.equal(calls, 1);
  assert.equal(cached.memoryUsed, 760 * 16384);
  assert.equal(cached.cpu, 100);
  time = 1000;
  const fresh = await status();
  assert.equal(calls, 2);
  assert.equal(fresh.memoryUsed, 660 * 16384);
});

test('failed or malformed vm_stat data fails closed and a later query can recover', async () => {
  const invalid = [
    '',
    vmStat().replace('16384 bytes', '0 bytes'),
    vmStat().replace(/^Pages purgeable:.*\n/m, ''),
    vmStat({ anonymous: 10, purgeable: 20 }),
    vmStat({ anonymous: 950 }),
    vmStat().replace('Pages occupied by compressor:    80.', 'Pages occupied by compressor:    9007199254740992.'),
  ];
  for (const output of invalid) {
    const status = macStatus({ readVm: async () => output });
    await assert.rejects(status());
  }
  let time = 0, attempts = 0;
  const status = macStatus({ now: () => time, readVm: async () => {
    attempts++;
    if (attempts === 2) throw new Error('unavailable');
    return vmStat({ anonymous: attempts === 1 ? 600 : 500 });
  } });
  assert.equal((await status()).memoryUsed, 760 * 16384);
  time = 1000;
  await assert.rejects(status(), /unavailable/);
  assert.equal((await status()).memoryUsed, 660 * 16384);
  assert.equal(attempts, 3);
});

test('non-macOS systems use free and total memory without running vm_stat', async () => {
  let calls = 0;
  const status = macStatus({ platform: 'linux', readFree: () => 333, readTotal: () => 1000, readVm: () => { calls++; } });
  const result = await status();
  assert.equal(result.memoryUsed, 667);
  assert.equal(result.memoryTotal, 1000);
  assert.equal(result.memory, 66.7);
  assert.equal(calls, 0);
});
