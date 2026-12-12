import test from 'node:test';
import assert from 'node:assert/strict';
import { startTelemetry } from '../telemetry.js';

class FakeElement {
  constructor() {
    this.textContent = '';
    this.attributes = new Map();
    this.properties = new Map();
    this.writes = 0;
    this.style = {
      getPropertyValue: name => this.properties.get(name) || '',
      setProperty: (name, value) => { this.writes++; this.properties.set(name, value); },
    };
  }
  setAttribute(name, value) { this.writes++; this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.writes++; this.attributes.delete(name); }
}

function fixture() {
  let now = 0, nextId = 0;
  const timers = new Map(), listeners = new Map();
  const doc = {
    hidden: false,
    addEventListener(type, listener) { listeners.set(type, listener); },
    removeEventListener(type, listener) { if (listeners.get(type) === listener) listeners.delete(type); },
    setHidden(hidden) { this.hidden = hidden; listeners.get('visibilitychange')?.(); },
  };
  const names = ['cpu', 'memory', 'capacity', 'memory-track', 'uptime', 'connection', 'cpu-line', 'cpu-area', 'cpu-dot'];
  const elements = Object.fromEntries(names.map(name => [name, new FakeElement()]));
  const root = { ownerDocument: doc, dataset: {}, querySelector: selector => elements[selector.slice(6, -1)] || null };
  const setTimer = (callback, delay) => { const id = ++nextId; timers.set(id, { callback, at: now + delay }); return id; };
  const clearTimer = id => timers.delete(id);
  async function flush() { for (let i = 0; i < 12; i++) await Promise.resolve(); }
  async function tick(ms) {
    const end = now + ms;
    while (true) {
      const next = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      now = next[1].at;
      timers.delete(next[0]);
      next[1].callback();
      await flush();
    }
    now = end;
    await flush();
  }
  const start = fetchImpl => startTelemetry(root, { fetchImpl, setTimer, clearTimer });
  return { doc, elements, root, start, flush, tick, timers, listeners };
}

const response = sample => ({ ok: true, json: async () => sample });
const sample = (cpu, memory = 42.6, uptime = 3 * 86400 + 2 * 3600 + 6 * 60) => ({ cpu, memory, uptime });

test('warms the first CPU reading quickly and renders measured status', async () => {
  const f = fixture(), calls = [];
  const samples = [{ ...sample(null), memoryUsed: 27.25 * 2 ** 30, memoryTotal: 64 * 2 ** 30 }, sample(26.7), sample(28.4, 53, 3660)];
  const cleanup = f.start((url, options) => { calls.push({ url, options }); return Promise.resolve(response(samples.shift())); });
  assert.equal(f.root.dataset.connection, 'pending');
  assert.equal(f.elements.cpu.textContent, '—');
  await f.flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/mac/status');
  assert.equal(calls[0].options.cache, 'no-store');
  assert.equal(f.root.dataset.connection, 'live');
  assert.equal(f.elements.connection.textContent, 'Mac 연결됨');
  assert.equal(f.elements.cpu.textContent, '—');
  assert.equal(f.elements.memory.textContent, '42.6');
  assert.equal(f.elements.capacity.textContent, '27.3 / 64 GB');
  assert.equal(f.elements['memory-track'].getAttribute('aria-valuenow'), '42.6');
  assert.equal(f.elements['memory-track'].style.getPropertyValue('--load'), '42.6%');
  assert.equal(f.elements.uptime.textContent, '3일 02시간 06분');
  assert.equal(f.elements['cpu-dot'].getAttribute('visibility'), 'hidden');
  assert.equal(f.elements['cpu-line'].getAttribute('d'), '');

  await f.tick(699);
  assert.equal(calls.length, 1);
  await f.tick(1);
  assert.equal(calls.length, 2);
  assert.equal(f.elements.cpu.textContent, '27');
  assert.equal(f.elements['cpu-dot'].getAttribute('visibility'), 'visible');
  assert.equal(f.elements['cpu-dot'].getAttribute('cx'), '236');
  assert.equal(f.elements['cpu-line'].getAttribute('d'), '');
  assert.equal(f.elements['cpu-area'].getAttribute('d'), '');
  await f.tick(2000);
  assert.equal(calls.length, 3);
  assert.equal(f.elements.cpu.textContent, '28');
  assert.equal(f.elements.memory.textContent, '53');
  assert.equal(f.elements.capacity.textContent, '');
  assert.equal(f.elements.uptime.textContent, '01시간 01분');
  assert.match(f.elements['cpu-line'].getAttribute('d'), /^M .* C /);
  assert.match(f.elements['cpu-area'].getAttribute('d'), / Z$/);
  cleanup();
});

test('history contains up to 30 actual observations, with a bounded smooth curve', async () => {
  const f = fixture();
  let calls = 0;
  const values = Array.from({ length: 35 }, (_, index) => index % 3 === 0 ? 5 : index % 3 === 1 ? 85 : 40);
  const cleanup = f.start(() => Promise.resolve(response(sample(values[calls++]))));
  await f.flush();
  for (let index = 1; index < values.length; index++) await f.tick(2000);
  assert.equal(calls, 35);
  const line = f.elements['cpu-line'].getAttribute('d');
  assert.equal((line.match(/ C /g) || []).length, 29);
  const numbers = line.match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.equal(numbers[0], 4);
  assert.equal(numbers.at(-2), 236);
  assert.equal(numbers.at(-1), Number(f.elements['cpu-dot'].getAttribute('cy')));
  assert.ok(numbers[1] >= 4 && numbers[1] <= 52);
  for (let index = 2; index < numbers.length; index += 6) {
    const previousY = numbers[index - 1], firstControlY = numbers[index + 1];
    const secondControlY = numbers[index + 3], nextY = numbers[index + 5];
    assert.ok(firstControlY >= Math.min(previousY, nextY) - 0.01 && firstControlY <= Math.max(previousY, nextY) + 0.01);
    assert.ok(secondControlY >= Math.min(previousY, nextY) - 0.01 && secondControlY <= Math.max(previousY, nextY) + 0.01);
    assert.ok(nextY >= 4 && nextY <= 52);
  }
  assert.ok(f.elements['cpu-area'].getAttribute('d').startsWith(line));
  cleanup();
});

test('null CPU retries quickly only once, with a minimum 25-point graph range', async () => {
  const f = fixture();
  const samples = [sample(null), sample(null), sample(50), sample(51)];
  let calls = 0;
  const cleanup = f.start(() => Promise.resolve(response(samples[calls++])));
  await f.flush();
  await f.tick(700);
  assert.equal(calls, 2);
  await f.tick(1999);
  assert.equal(calls, 2);
  await f.tick(1);
  assert.equal(calls, 3);
  await f.tick(2000);
  const numbers = f.elements['cpu-line'].getAttribute('d').match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.equal(numbers[0], 210.22);
  assert.equal(numbers.at(-2), 236);
  assert.ok(Math.abs(numbers[1] - numbers.at(-1)) < 2);
  cleanup();
});

test('failure clears stale readings and history, then recovers with new data', async () => {
  const f = fixture();
  let calls = 0;
  const answers = [response(sample(10)), response(sample(20)), { ok: false }, response(sample(30))];
  const cleanup = f.start(() => Promise.resolve(answers[calls++]));
  await f.flush();
  await f.tick(2000);
  assert.match(f.elements['cpu-line'].getAttribute('d'), / C /);
  await f.tick(2000);
  assert.equal(f.root.dataset.connection, 'offline');
  assert.equal(f.elements.connection.textContent, '연결 끊김');
  assert.equal(f.elements.cpu.textContent, '—');
  assert.equal(f.elements.memory.textContent, '—');
  assert.equal(f.elements.uptime.textContent, '—');
  assert.equal(f.elements['memory-track'].getAttribute('aria-valuenow'), null);
  assert.equal(f.elements['memory-track'].style.getPropertyValue('--load'), '0%');
  assert.equal(f.elements['cpu-line'].getAttribute('d'), '');
  assert.equal(f.elements['cpu-dot'].getAttribute('visibility'), 'hidden');
  await f.tick(2000);
  assert.equal(f.root.dataset.connection, 'live');
  assert.equal(f.elements.cpu.textContent, '30');
  assert.equal(f.elements['cpu-dot'].getAttribute('visibility'), 'visible');
  assert.equal(f.elements['cpu-line'].getAttribute('d'), '');
  cleanup();
});

test('visibility pauses polling and ignores old requests without overlapping', async () => {
  const f = fixture();
  let calls = 0, resolveFirst, signal;
  const cleanup = f.start((_url, options) => {
    calls++;
    if (calls === 1) { signal = options.signal; return new Promise(resolve => { resolveFirst = resolve; }); }
    return Promise.resolve(response(sample(65)));
  });
  f.doc.setHidden(true);
  assert.equal(signal.aborted, true);
  assert.equal(f.root.dataset.connection, 'pending');
  await f.tick(10000);
  assert.equal(calls, 1);
  f.doc.setHidden(false);
  await f.tick(1000);
  assert.equal(calls, 1);
  resolveFirst(response(sample(12)));
  await f.flush();
  assert.equal(f.elements.cpu.textContent, '—');
  await f.tick(0);
  assert.equal(calls, 2);
  assert.equal(f.elements.cpu.textContent, '65');
  cleanup();
  assert.equal(f.listeners.size, 0);
  await f.tick(10000);
  assert.equal(calls, 2);
});

test('timed-out or malformed responses do not leave stale values displayed', async () => {
  const f = fixture();
  let calls = 0, resolveHanging, hangingSignal;
  const cleanup = f.start((_url, { signal }) => {
    calls++;
    if (calls === 1) return Promise.resolve(response(sample(11)));
    if (calls === 2) { hangingSignal = signal; return new Promise(resolve => { resolveHanging = resolve; }); }
    return Promise.resolve(response({ cpu: 12, memory: 120, uptime: 200 }));
  });
  await f.flush();
  await f.tick(2000);
  assert.equal(calls, 2);
  await f.tick(5000);
  assert.equal(hangingSignal.aborted, true);
  assert.equal(f.root.dataset.connection, 'offline');
  assert.equal(f.elements.cpu.textContent, '—');
  await f.tick(5000);
  assert.equal(calls, 2);
  resolveHanging(response(sample(99)));
  await f.flush();
  assert.equal(f.elements.cpu.textContent, '—');
  await f.tick(2000);
  assert.equal(calls, 3);
  assert.equal(f.root.dataset.connection, 'offline');
  assert.equal(f.elements.memory.textContent, '—');
  cleanup();
});
