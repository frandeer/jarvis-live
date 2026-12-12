import { execFile } from 'node:child_process';
import { cpus, freemem, totalmem, uptime } from 'node:os';
import { performance } from 'node:perf_hooks';

const APPS = new Map([
  ['finder', 'com.apple.finder'],
  ['safari', 'com.apple.Safari'],
  ['notes', 'com.apple.Notes'],
  ['calendar', 'com.apple.iCal'],
  ['calculator', 'com.apple.calculator'],
  ['music', 'com.apple.Music'],
]);
const MIN_SAMPLE_MS = 500;
const MAX_SAMPLE_MS = 10000;

function cpuSample(cores, at) {
  if (!cores.length) return null;
  let idle = 0, total = 0;
  for (const core of cores) {
    const times = core.times;
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { at, idle, total, count: cores.length };
}

// Samples are shared between requests; very close requests reuse the last result.
export function createMacStatus({ readCpus = cpus, readFree = freemem, readTotal = totalmem, readUptime = uptime, now = () => performance.now() } = {}) {
  let previous = null, cpu = null;
  return () => {
    const at = now();
    const elapsed = previous ? at - previous.at : Infinity;
    if (!previous || elapsed >= MIN_SAMPLE_MS || elapsed < 0) {
      const current = cpuSample(readCpus(), at);
      cpu = null;
      if (current && previous && elapsed >= MIN_SAMPLE_MS && elapsed <= MAX_SAMPLE_MS && current.count === previous.count) {
        const total = current.total - previous.total;
        const idle = current.idle - previous.idle;
        if (total > 0 && idle >= 0 && idle <= total) cpu = Math.round((1 - idle / total) * 1000) / 10;
      }
      previous = current;
    }
    const total = readTotal(), free = readFree();
    if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(free) || free < 0 || free > total) throw new Error('Invalid memory sample');
    const seconds = readUptime();
    if (!Number.isFinite(seconds) || seconds < 0) throw new Error('Invalid uptime sample');
    return { cpu, memory: Math.round((1 - free / total) * 1000) / 10, uptime: seconds };
  };
}

export function openMacApp(id, launch = execFile) {
  const bundle = APPS.get(id);
  if (!bundle) return Promise.resolve({ status: 404, body: { error: '지원하지 않는 앱입니다.' } });
  return new Promise(resolve => {
    const done = error => resolve(error
      ? { status: 500, body: { error: '앱을 여는 데 실패했습니다.' } }
      : { status: 200, body: { ok: true } });
    try { launch('/usr/bin/open', ['-b', bundle], { timeout: 10000 }, done); }
    catch (error) { done(error); }
  });
}
