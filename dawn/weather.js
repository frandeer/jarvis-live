export const defaultCity = Object.freeze({ name: '서울', latitude: 37.5665, longitude: 126.978 });

const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast';
const SEARCH_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const TIMEOUT_MS = 8000;
const WEATHER_TTL_MS = 10 * 60 * 1000;
const SEARCH_TTL_MS = 15 * 60 * 1000;
const MAX_STALE_MS = 6 * 60 * 60 * 1000;
const MAX_SOURCE_AGE_MS = 60 * 60 * 1000;
const STORAGE_PREFIX = 'dawn-weather-v1:';
const weatherCache = new Map(), weatherPending = new Map();
const searchCache = new Map(), searchPending = new Map();

// GeoNames does not index some common short Korean city names, such as 서울 and 부산.
const KOREAN_CITIES = {
  '서울': 'Seoul', '부산': 'Busan', '대구': 'Daegu', '인천': 'Incheon', '광주': 'Gwangju',
  '대전': 'Daejeon', '울산': 'Ulsan', '세종': 'Sejong', '수원': 'Suwon', '용인': 'Yongin',
  '고양': 'Goyang', '성남': 'Seongnam', '청주': 'Cheongju', '창원': 'Changwon', '화성': 'Hwaseong',
  '부천': 'Bucheon', '남양주': 'Namyangju', '전주': 'Jeonju', '천안': 'Cheonan', '안산': 'Ansan',
  '안양': 'Anyang', '포항': 'Pohang', '김해': 'Gimhae', '평택': 'Pyeongtaek', '제주': 'Jeju',
  '서귀포': 'Seogwipo', '춘천': 'Chuncheon', '강릉': 'Gangneung', '원주': 'Wonju', '속초': 'Sokcho',
  '여수': 'Yeosu', '순천': 'Suncheon', '목포': 'Mokpo', '군산': 'Gunsan', '경주': 'Gyeongju',
  '진주': 'Jinju', '구미': 'Gumi', '김포': 'Gimpo', '파주': 'Paju', '안성': 'Anseong',
  '양산': 'Yangsan', '거제': 'Geoje', '광명': 'Gwangmyeong', '오산': 'Osan', '아산': 'Asan',
  '경산': 'Gyeongsan', '도쿄': 'Tokyo', '오사카': 'Osaka', '후쿠오카': 'Fukuoka', '교토': 'Kyoto',
  '삿포로': 'Sapporo', '나고야': 'Nagoya', '오키나와': 'Okinawa', '홍콩': 'Hong Kong', '타이베이': 'Taipei',
  '싱가포르': 'Singapore', '베이징': 'Beijing', '상하이': 'Shanghai', '뉴욕': 'New York',
  '로스앤젤레스': 'Los Angeles', '샌프란시스코': 'San Francisco', '시애틀': 'Seattle', '런던': 'London',
  '파리': 'Paris', '로마': 'Rome', '베를린': 'Berlin', '바르셀로나': 'Barcelona', '시드니': 'Sydney',
  '방콕': 'Bangkok', '하노이': 'Hanoi', '호치민': 'Ho Chi Minh', '호찌민': 'Ho Chi Minh', '다낭': 'Da Nang',
};

const CONDITIONS = {
  0: ['맑음', 'clear'], 1: ['대체로 맑음', 'clear'], 2: ['구름 조금', 'partly'], 3: ['흐림', 'cloud'],
  45: ['안개', 'fog'], 48: ['서리 안개', 'fog'], 51: ['약한 이슬비', 'rain'], 53: ['이슬비', 'rain'],
  55: ['짙은 이슬비', 'rain'], 56: ['약한 어는 이슬비', 'rain'], 57: ['강한 어는 이슬비', 'rain'],
  61: ['약한 비', 'rain'], 63: ['비', 'rain'], 65: ['강한 비', 'rain'], 66: ['약한 어는 비', 'rain'],
  67: ['강한 어는 비', 'rain'], 71: ['약한 눈', 'snow'], 73: ['눈', 'snow'], 75: ['강한 눈', 'snow'],
  77: ['싸락눈', 'snow'], 80: ['약한 소나기', 'rain'], 81: ['소나기', 'rain'], 82: ['강한 소나기', 'rain'],
  85: ['약한 눈 소나기', 'snow'], 86: ['강한 눈 소나기', 'snow'], 95: ['뇌우', 'storm'],
  96: ['우박을 동반한 뇌우', 'storm'], 97: ['강한 뇌우', 'storm'], 99: ['강한 우박을 동반한 뇌우', 'storm'],
};
const ICONS = new Set(['sun', 'moon', 'cloud-sun', 'cloud-moon', 'cloud', 'fog', 'rain', 'snow', 'storm', 'unknown']);

async function requestJson(url) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error('날씨 요청 시간이 초과되었습니다.')); }, TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      (async () => {
        const response = await fetch(url, { signal: controller.signal, credentials: 'omit', cache: 'no-store' });
        if (!response.ok) throw new Error('날씨 서버에 연결하지 못했습니다.');
        const data = await response.json();
        if (!data || typeof data !== 'object' || data.error) throw new Error('날씨 응답이 올바르지 않습니다.');
        return data;
      })(),
      timeout,
    ]);
  } finally { clearTimeout(timer); }
}

function coordinates(city) {
  const { latitude, longitude } = city || {};
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new TypeError('도시 좌표가 올바르지 않습니다.');
  }
  return { latitude, longitude };
}

function remember(map, key, value) {
  map.delete(key);
  map.set(key, value);
  if (map.size > 40) map.delete(map.keys().next().value);
}

function regionFor(item) {
  const parts = [item.admin1, item.country].filter(part => typeof part === 'string' && part.trim() && part !== item.name);
  return [...new Set(parts)].join(' · ');
}

export async function searchCities(text) {
  if (typeof text !== 'string') return [];
  const input = text.trim().normalize('NFC').replace(/\s+/g, ' ').slice(0, 80);
  if (Array.from(input).length < 2) return [];
  const short = input.replace(/(?:특별자치시|특별시|광역시|시)$/u, '');
  const alias = KOREAN_CITIES[input] || KOREAN_CITIES[short];
  const query = alias || input;
  const key = query.toLocaleLowerCase('en-US');
  const cached = searchCache.get(key);
  if (cached && Date.now() >= cached.at && Date.now() - cached.at < SEARCH_TTL_MS) return cached.results.map(item => ({ ...item }));
  if (searchPending.has(key)) return (await searchPending.get(key)).map(item => ({ ...item }));
  let promise;
  promise = (async () => {
    const queries = !alias && /^[가-힣]{2,8}$/u.test(input) && !input.endsWith('시') ? [`${input}시`, query] : [query];
    const searches = await Promise.allSettled(queries.map(async name => {
      const url = new URL(SEARCH_URL);
      url.search = new URLSearchParams({ name, count: '12', language: 'ko', format: 'json' }).toString();
      const payload = await requestJson(url);
      if (payload.results !== undefined && !Array.isArray(payload.results)) throw new Error('도시 검색 결과가 올바르지 않습니다.');
      return payload.results || [];
    }));
    if (searches.every(result => result.status === 'rejected')) throw searches[0].reason;
    const seen = new Set();
    const results = [];
    for (const item of searches.flatMap(result => result.status === 'fulfilled' ? result.value : [])) {
      if (!item || typeof item.name !== 'string' || !item.name.trim()
        || (item.feature_code && (typeof item.feature_code !== 'string' || !item.feature_code.startsWith('PPL')))) continue;
      try { coordinates(item); } catch { continue; }
      const id = `${item.name}:${item.latitude}:${item.longitude}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const region = regionFor(item);
      results.push({ name: item.name, latitude: item.latitude, longitude: item.longitude, ...(region ? { region } : {}) });
    }
    remember(searchCache, key, { at: Date.now(), results });
    return results;
  })().finally(() => { if (searchPending.get(key) === promise) searchPending.delete(key); });
  searchPending.set(key, promise);
  return (await promise).map(item => ({ ...item }));
}

function validSample(sample) {
  return sample && Number.isFinite(sample.temp) && Number.isFinite(sample.high) && Number.isFinite(sample.low) && sample.high >= sample.low
    && Number.isFinite(sample.rain) && sample.rain >= 0 && sample.rain <= 100
    && typeof sample.description === 'string' && ICONS.has(sample.icon) && typeof sample.isDay === 'boolean'
    && Number.isFinite(sample.updatedAt) && sample.updatedAt >= 0;
}

function readCached(key) {
  let entry = weatherCache.get(key);
  if (!entry) {
    try { entry = JSON.parse(localStorage.getItem(STORAGE_PREFIX + key)); } catch {}
  }
  if (!entry || !Number.isFinite(entry.at) || entry.at < 0 || typeof entry.timezone !== 'string' || !validSample(entry.sample)) return null;
  remember(weatherCache, key, entry);
  return entry;
}

function sameDay(timezone, first, second) {
  try {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    return day.format(first) === day.format(second);
  } catch { return false; }
}

function normalizeWeather(payload) {
  const current = payload.current, daily = payload.daily;
  const temp = current?.temperature_2m, high = daily?.temperature_2m_max?.[0];
  const low = daily?.temperature_2m_min?.[0], rain = daily?.precipitation_probability_max?.[0];
  const code = current?.weather_code, daytime = current?.is_day, time = current?.time;
  if (!Number.isFinite(temp) || !Number.isFinite(high) || !Number.isFinite(low) || high < low || !Number.isFinite(rain)
    || rain < 0 || rain > 100 || !Number.isInteger(code) || ![0, 1].includes(daytime)
    || !Number.isSafeInteger(time) || time < 0 || !Number.isSafeInteger(time * 1000)
    || typeof payload.timezone !== 'string' || !payload.timezone || !sameDay(payload.timezone, Date.now(), Date.now())) {
    throw new Error('날씨 응답이 올바르지 않습니다.');
  }
  const isDay = daytime === 1;
  const [description, kind] = CONDITIONS[code] || ['날씨 정보 없음', 'unknown'];
  const icon = kind === 'clear' ? (isDay ? 'sun' : 'moon') : kind === 'partly' ? (isDay ? 'cloud-sun' : 'cloud-moon') : kind;
  return { temp, high, low, rain, description, icon, isDay, updatedAt: time * 1000, stale: false };
}

export async function getWeather(city = defaultCity, { force = false } = {}) {
  const { latitude, longitude } = coordinates(city);
  const key = `${latitude},${longitude}`;
  const now = Date.now();
  const cached = readCached(key);
  const age = cached ? now - cached.at : Infinity;
  if (!force && cached && age >= 0 && age < WEATHER_TTL_MS && sameDay(cached.timezone, cached.at, now)) {
    return { ...cached.sample, stale: now - cached.sample.updatedAt > MAX_SOURCE_AGE_MS };
  }
  if (weatherPending.has(key)) return { ...await weatherPending.get(key) };
  let promise;
  promise = (async () => {
    try {
      const url = new URL(WEATHER_URL);
      url.search = new URLSearchParams({
        latitude: String(latitude), longitude: String(longitude),
        current: 'temperature_2m,weather_code,is_day',
        daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max',
        timezone: 'auto', forecast_days: '1', timeformat: 'unixtime',
      }).toString();
      const payload = await requestJson(url);
      const sample = normalizeWeather(payload);
      sample.stale = Date.now() - sample.updatedAt > MAX_SOURCE_AGE_MS;
      const entry = { at: Date.now(), timezone: payload.timezone, sample };
      remember(weatherCache, key, entry);
      try { localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(entry)); } catch {}
      return sample;
    } catch (error) {
      const fallbackAge = cached ? Date.now() - cached.at : Infinity;
      if (cached && fallbackAge >= 0 && fallbackAge <= MAX_STALE_MS) return { ...cached.sample, stale: true };
      throw error;
    }
  })().finally(() => { if (weatherPending.get(key) === promise) weatherPending.delete(key); });
  weatherPending.set(key, promise);
  return { ...await promise };
}
