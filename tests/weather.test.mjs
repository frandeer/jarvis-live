import test from 'node:test';
import assert from 'node:assert/strict';

let serial = 0;
const freshModule = () => import(`../dawn/weather.js?test=${++serial}`);
const response = data => ({ ok: true, json: async () => data });
const sample = (now, { code = 0, isDay = 1, timezone = 'Asia/Seoul' } = {}) => ({
  timezone,
  current: { temperature_2m: 12.4, weather_code: code, is_day: isDay, time: Math.floor(now / 1000) - 900 },
  daily: { temperature_2m_max: [17.7], temperature_2m_min: [5.3], precipitation_probability_max: [35] },
});
function fakeStorage(t, initial = []) {
  const values = new Map(initial);
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  } });
  t.after(() => { if (old) Object.defineProperty(globalThis, 'localStorage', old); else delete globalThis.localStorage; });
  return values;
}

test('forecast requests only selected coordinates and returns real values with correct time and units', async t => {
  const now = Date.UTC(2026, 11, 13, 3);
  t.mock.method(Date, 'now', () => now);
  fakeStorage(t);
  let requested;
  t.mock.method(globalThis, 'fetch', async (url, options) => { requested = { url: new URL(url), options }; return response(sample(now, { code: 2, isDay: 0 })); });
  const { defaultCity, getWeather } = await freshModule();
  const result = await getWeather(defaultCity);
  assert.deepEqual(result, { temp: 12.4, high: 17.7, low: 5.3, rain: 35, description: '구름 조금', icon: 'cloud-moon', isDay: false, updatedAt: now - 900000, stale: false });
  assert.equal(requested.url.origin, 'https://api.open-meteo.com');
  assert.equal(requested.url.searchParams.get('latitude'), String(defaultCity.latitude));
  assert.equal(requested.url.searchParams.get('longitude'), String(defaultCity.longitude));
  assert.equal(requested.url.searchParams.get('timezone'), 'auto');
  assert.equal(requested.url.searchParams.get('timeformat'), 'unixtime');
  assert.match(requested.url.searchParams.get('current'), /temperature_2m/);
  assert.match(requested.url.searchParams.get('daily'), /precipitation_probability_max/);
  assert.equal(requested.options.credentials, 'omit');
});

test('search supports Korean aliases and English, localized results, and filters non-cities', async t => {
  fakeStorage(t);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const query = new URL(url).searchParams;
    calls.push(query);
    return response({ results: [
      { name: '서울특별시', latitude: 37.566, longitude: 126.9784, country: '대한민국', admin1: '서울특별시', feature_code: 'PPLC' },
      { name: '산', latitude: 35, longitude: 128, feature_code: 'MT' },
      { name: '고장난 좌표', latitude: 500, longitude: 128, feature_code: 'PPL' },
      { name: '서울특별시', latitude: 37.566, longitude: 126.9784, feature_code: 'PPLC' },
    ] });
  });
  const { searchCities } = await freshModule();
  const seoul = await searchCities('서울');
  assert.deepEqual(seoul, [{ name: '서울특별시', latitude: 37.566, longitude: 126.9784, region: '대한민국' }]);
  assert.equal(calls[0].get('name'), 'Seoul');
  assert.equal(calls[0].get('language'), 'ko');
  assert.deepEqual(await searchCities('Seoul'), seoul);
  assert.equal(calls.length, 1);
  await searchCities('부산광역시');
  assert.equal(calls.at(-1).get('name'), 'Busan');
  await searchCities('London');
  assert.equal(calls.at(-1).get('name'), 'London');
  assert.deepEqual(await searchCities('서'), []);
});

test('Korean names outside the alias list also try the city suffix', async t => {
  fakeStorage(t);
  const names = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const name = new URL(url).searchParams.get('name');
    names.push(name);
    return response({ results: name === '안동시'
      ? [{ name: '안동시', latitude: 36.568, longitude: 128.73, feature_code: 'PPLA', admin1: '경상북도', country: '대한민국' }]
      : [] });
  });
  const { searchCities } = await freshModule();
  assert.equal((await searchCities('안동'))[0].name, '안동시');
  assert.deepEqual(names.sort(), ['안동', '안동시']);
});

test('weather cache is reused, stale fallback is labelled and expired fallback fails', async t => {
  let now = Date.UTC(2026, 11, 13, 3), calls = 0;
  t.mock.method(Date, 'now', () => now);
  fakeStorage(t);
  t.mock.method(globalThis, 'fetch', async () => { calls++; if (calls > 1) throw new Error('offline'); return response(sample(now)); });
  const { defaultCity, getWeather } = await freshModule();
  const original = await getWeather(defaultCity);
  original.temp = 999;
  const cached = await getWeather(defaultCity);
  assert.equal(cached.temp, 12.4);
  assert.equal(cached.stale, false);
  assert.equal(calls, 1);
  now += 11 * 60 * 1000;
  const stale = await getWeather(defaultCity);
  assert.equal(stale.stale, true);
  assert.equal(stale.updatedAt, cached.updatedAt);
  assert.equal(stale.temp, 12.4);
  now += 6 * 60 * 60 * 1000;
  await assert.rejects(getWeather(defaultCity), /offline/);
});

test('forced refresh bypasses a fresh cache and still falls back on failure', async t => {
  const now = Date.UTC(2026, 11, 13, 3);
  t.mock.method(Date, 'now', () => now);
  fakeStorage(t);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    if (calls === 3) throw new Error('offline');
    const payload = sample(now);
    payload.current.temperature_2m = calls;
    return response(payload);
  });
  const { getWeather, defaultCity } = await freshModule();
  assert.equal((await getWeather(defaultCity)).temp, 1);
  assert.equal((await getWeather(defaultCity)).temp, 1);
  assert.equal((await getWeather(defaultCity, { force: true })).temp, 2);
  const fallback = await getWeather(defaultCity, { force: true });
  assert.equal(fallback.temp, 2);
  assert.equal(fallback.stale, true);
  assert.equal(calls, 3);
});

test('persisted cache works after module reload and tolerates unavailable storage', async t => {
  const now = Date.UTC(2026, 11, 13, 3);
  t.mock.method(Date, 'now', () => now);
  const values = fakeStorage(t);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return response(sample(now)); });
  const first = await freshModule();
  await first.getWeather(first.defaultCity);
  assert.equal(values.size, 1);
  const second = await freshModule();
  assert.equal((await second.getWeather(second.defaultCity)).temp, 12.4);
  assert.equal(calls, 1);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('denied'); } });
  const third = await freshModule();
  assert.equal((await third.getWeather(third.defaultCity)).temp, 12.4);
  assert.equal(calls, 2);
});

test('concurrent requests are coalesced and return independent results', async t => {
  const now = Date.UTC(2026, 11, 13, 3);
  t.mock.method(Date, 'now', () => now);
  fakeStorage(t);
  let calls = 0, resolve;
  t.mock.method(globalThis, 'fetch', () => { calls++; return new Promise(done => { resolve = done; }); });
  const { getWeather, defaultCity } = await freshModule();
  const first = getWeather(defaultCity), second = getWeather(defaultCity);
  assert.equal(calls, 1);
  resolve(response(sample(now)));
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual(a, b);
  assert.notEqual(a, b);
});

test('timeout aborts the request and returns a labelled cached sample, or rejects with no sample', async t => {
  let now = Date.UTC(2026, 11, 13, 3), calls = 0, signal;
  t.mock.method(Date, 'now', () => now);
  fakeStorage(t);
  const actualSetTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => actualSetTimeout(callback, delay === 8000 ? 5 : delay));
  t.mock.method(globalThis, 'fetch', (_url, options) => {
    calls++;
    if (calls === 1) return Promise.resolve(response(sample(now)));
    signal = options.signal;
    return new Promise(() => {});
  });
  const { getWeather, defaultCity } = await freshModule();
  await getWeather(defaultCity);
  now += 11 * 60 * 1000;
  assert.equal((await getWeather(defaultCity)).stale, true);
  assert.equal(signal.aborted, true);
  await assert.rejects(getWeather({ name: 'new', latitude: 45, longitude: 90 }), /초과/);
  assert.equal(signal.aborted, true);
});

test('local midnight invalidates even an otherwise fresh cache', async t => {
  let now = Date.UTC(2026, 11, 13, 7, 59), calls = 0;
  t.mock.method(Date, 'now', () => now);
  fakeStorage(t);
  t.mock.method(globalThis, 'fetch', async () => { calls++; return response(sample(now, { timezone: 'America/Los_Angeles' })); });
  const { getWeather } = await freshModule();
  const city = { name: 'Los Angeles', latitude: 34.05, longitude: -118.24 };
  await getWeather(city);
  now += 2 * 60 * 1000;
  await getWeather(city);
  assert.equal(calls, 2);
});

test('invalid coordinates, HTTP errors, and incomplete data are not fabricated', async t => {
  fakeStorage(t);
  let data = { ok: false };
  t.mock.method(globalThis, 'fetch', async () => data);
  const { getWeather, searchCities, defaultCity } = await freshModule();
  await assert.rejects(getWeather({ latitude: 91, longitude: 0 }), /좌표/);
  await assert.rejects(getWeather(defaultCity), /연결/);
  await assert.rejects(searchCities('Seoul'), /연결/);
  const incomplete = sample(Date.now());
  incomplete.daily.precipitation_probability_max = [null];
  data = response(incomplete);
  await assert.rejects(getWeather(defaultCity), /올바르지/);
});

test('unknown condition is explicit, and older source data is marked stale', async t => {
  const now = Date.UTC(2026, 11, 13, 3);
  t.mock.method(Date, 'now', () => now);
  fakeStorage(t);
  const payload = sample(now, { code: 123 });
  payload.current.time -= 7200;
  t.mock.method(globalThis, 'fetch', async () => response(payload));
  const { getWeather, defaultCity } = await freshModule();
  const result = await getWeather(defaultCity);
  assert.equal(result.icon, 'unknown');
  assert.equal(result.description, '날씨 정보 없음');
  assert.equal(result.stale, true);
});
