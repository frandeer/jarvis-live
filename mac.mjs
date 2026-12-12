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
const MEMORY_CACHE_MS = 1000;

function readVmStat() {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/vm_stat', [], { encoding: 'utf8', timeout: 2000, maxBuffer: 65536 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

function memoryFromVmStat(output, total) {
  if (typeof output !== 'string') throw new Error('Invalid vm_stat output');
  const pageSize = Number(output.match(/page size of\s+(\d+)\s+bytes/)?.[1]);
  if (!Number.isSafeInteger(pageSize) || pageSize <= 0) throw new Error('Invalid vm_stat page size');
  const counts = new Map();
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(/^\s*([^:]+):\s*(\d+)\.?\s*$/);
    if (!match) continue;
    const count = Number(match[2]);
    if (!Number.isSafeInteger(count)) throw new Error('Invalid vm_stat page count');
    counts.set(match[1].trim(), count);
  }
  const get = name => {
    const value = counts.get(name);
    if (value === undefined) throw new Error('Missing vm_stat page count');
    return value;
  };
  const anonymous = counts.has('Anonymous pages') ? get('Anonymous pages')
    : get('Pages active') + get('Pages inactive') + get('Pages speculative') - get('File-backed pages');
  const purgeable = get('Pages purgeable');
  // Match App Memory + Wired + Compressed; tag storage is already included in wired/compressor.
  const used = (anonymous - purgeable + get('Pages wired down') + get('Pages occupied by compressor')) * pageSize;
  if (!Number.isSafeInteger(anonymous) || anonymous < purgeable || !Number.isSafeInteger(used) || used < 0 || used > total) {
    throw new Error('Invalid memory sample');
  }
  return used;
}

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
export function createMacStatus({ readCpus = cpus, readFree = freemem, readTotal = totalmem, readUptime = uptime, now = () => performance.now(), platform = process.platform, readVm = readVmStat } = {}) {
  let previous = null, cpu = null, cachedMemory = null, memoryInFlight = null;
  function memorySample() {
    const at = now();
    if (cachedMemory && at >= cachedMemory.at && at - cachedMemory.at < MEMORY_CACHE_MS) return Promise.resolve(cachedMemory.value);
    if (memoryInFlight) return memoryInFlight;
    let request;
    request = Promise.resolve().then(async () => {
      const total = readTotal();
      if (!Number.isSafeInteger(total) || total <= 0) throw new Error('Invalid memory sample');
      let used;
      if (platform === 'darwin') used = memoryFromVmStat(await readVm(), total);
      else {
        const free = readFree();
        if (!Number.isSafeInteger(free) || free < 0 || free > total) throw new Error('Invalid memory sample');
        used = total - free;
      }
      const value = { memory: Math.round(used / total * 1000) / 10, memoryUsed: used, memoryTotal: total };
      cachedMemory = { at: now(), value };
      return value;
    }).finally(() => { if (memoryInFlight === request) memoryInFlight = null; });
    memoryInFlight = request;
    return request;
  }
  return async () => {
    const memory = await memorySample();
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
    const seconds = readUptime();
    if (!Number.isFinite(seconds) || seconds < 0) throw new Error('Invalid uptime sample');
    return { cpu, ...memory, uptime: seconds };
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
