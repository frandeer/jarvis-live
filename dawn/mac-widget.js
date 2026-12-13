const STORAGE_KEY = 'jarvis-launcher-v1';
const LIMIT = 6;
const POLL_MS = 5_000;
const ALIASES = new Map([
  ['com.apple.finder', '파인더'], ['com.apple.safari', '사파리'],
  ['com.apple.notes', '메모'], ['com.apple.ical', '캘린더 달력 일정'],
  ['com.apple.calculator', '계산기'], ['com.apple.music', '음악 뮤직'],
  ['com.apple.terminal', '터미널'], ['com.apple.dt.xcode', '엑스코드'],
  ['com.google.chrome', '크롬'], ['com.citrolabs.ego.lite', '이고라이트 에고라이트'],
  ['com.mitchellh.ghostty', '고스티'], ['com.kakao.kakaotalkmac', '카카오톡 카톡'],
  ['com.tinyspeck.slackmacgap', '슬랙'], ['notion.id', '노션'],
  ['com.microsoft.vscode', '비주얼스튜디오 코드 브이에스코드'],
  ['com.figma.desktop', '피그마'], ['com.spotify.client', '스포티파이'],
  ['com.hnc.discord', '디스코드'],
]);
let widgetSequence = 0;

const normalize = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
const validPercent = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;

function chooseApps(catalog, saved) {
  const lookup = new Map(catalog.apps.map(app => [app.id, app]));
  const resolve = ids => [...new Set(ids)].map(id => lookup.get(id)).filter(Boolean).slice(0, LIMIT);
  const selected = Array.isArray(saved) ? resolve(saved) : [];
  return selected.length ? selected : resolve([...(catalog.recommended || []), ...lookup.keys()]);
}

function readSaved() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch { return null; }
}

function make(doc, tag, className, value) {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
}

/** Mount a Mac launcher. The client owns local requests and browser permissions. */
export function mountMacWidget(root, client) {
  if (!root || !client) return () => {};
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const id = `jm-heading-${++widgetSequence}`;
  root.classList.add('jm-widget');
  root.setAttribute('aria-label', 'Mac 빠른 실행');
  root.innerHTML = `
    <div class="jm-panel">
      <div class="jm-head">
        <div class="jm-name"><span class="jm-dot" aria-hidden="true"></span><span data-jm-name>이 Mac</span></div>
        <div class="jm-actions">
          <a class="jm-home" target="_blank" rel="noopener noreferrer" title="JARVIS 열기" aria-label="JARVIS 열기">↗</a>
          <button class="jm-edit" type="button" title="빠른 실행 앱 편집">편집</button>
        </div>
      </div>
      <div class="jm-connected" hidden>
        <div class="jm-metrics">
          <div class="jm-metric" data-jm-cpu role="group"><div><span>CPU</span><strong>—</strong></div><span class="jm-track"><i></i></span></div>
          <div class="jm-metric" data-jm-memory role="group"><div><span>RAM</span><strong>—</strong></div><span class="jm-track"><i></i></span></div>
        </div>
        <div class="jm-launchers" aria-label="빠른 실행 앱"></div>
        <div class="jm-app-message" hidden></div>
      </div>
      <div class="jm-disconnected">
        <p class="jm-description"></p>
        <div class="jm-connect-row"><button class="jm-connect" type="button">연결</button><span class="jm-connect-hint"></span></div>
      </div>
      <div class="jm-feedback" role="status" aria-live="polite"></div>
    </div>`;
  const $ = selector => root.querySelector(selector);
  const name = $('[data-jm-name]');
  const home = $('.jm-home');
  const edit = $('.jm-edit');
  const connected = $('.jm-connected');
  const disconnected = $('.jm-disconnected');
  const description = $('.jm-description');
  const connect = $('.jm-connect');
  const connectHint = $('.jm-connect-hint');
  const launchers = $('.jm-launchers');
  const appMessage = $('.jm-app-message');
  const cpu = $('[data-jm-cpu]');
  const memory = $('[data-jm-memory]');
  const feedback = $('.jm-feedback');
  if (client.home) home.href = client.home;
  else home.hidden = true;

  const dialog = make(doc, 'dialog', 'jm-dialog');
  dialog.setAttribute('aria-labelledby', id);
  dialog.innerHTML = `
    <div class="jm-dialog-top"><div><span class="jm-eyebrow">QUICK LAUNCH</span><h2 id="${id}">빠른 실행 편집</h2></div>
      <button class="jm-dialog-close" type="button" aria-label="닫기">×</button></div>
    <p class="jm-dialog-intro">이 Mac에서 자주 쓰는 앱을 최대 6개까지 골라보세요.</p>
    <div class="jm-selected-head"><span>선택한 앱 <strong data-jm-count></strong></span><button class="jm-recommend" type="button">자동 추천</button></div>
    <div class="jm-selected" aria-label="선택한 앱"></div>
    <p class="jm-dialog-note" aria-live="polite"></p>
    <label class="jm-search-label"><span>앱 검색</span><input class="jm-search" type="search" placeholder="이름 또는 별칭 검색" autocomplete="off" maxlength="120"></label>
    <div class="jm-results" aria-label="설치된 앱 검색 결과"></div>
    <div class="jm-dialog-bottom"><span>이 브라우저에 저장됩니다</span><button class="jm-save" type="button">저장</button></div>`;
  doc.body.append(dialog);
  const d = selector => dialog.querySelector(selector);
  const selected = d('.jm-selected');
  const total = d('[data-jm-count]');
  const recommend = d('.jm-recommend');
  const note = d('.jm-dialog-note');
  const search = d('.jm-search');
  const results = d('.jm-results');
  const save = d('.jm-save');

  let disposed = false, authorized = false, intersecting = true;
  let accessPending = false, restartAccess = false, statusPending = false, pollRequested = false;
  let catalogPending = false, catalogRetryAt = 0, catalog = null, favorites = [], automatic = true;
  let draft = [], draftAutomatic = true, replacement = null;
  let epoch = 0, timer = null, feedbackTimer = null, failures = 0, mayResample = true;
  let wantedIcons = new Set();
  const icons = new Map(), iconPending = new Map(), failedIcons = new Set();
  const active = () => !disposed && !doc.hidden && intersecting;

  function tell(message) {
    if (disposed) return;
    feedback.textContent = message;
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => { if (!disposed) feedback.textContent = ''; }, 4500);
  }
  function setState(state, detail = '') {
    if (disposed) return;
    root.dataset.jmState = state;
    const ready = state === 'ready';
    connected.hidden = !ready;
    disconnected.hidden = ready;
    edit.hidden = !ready;
    edit.disabled = !catalog?.apps?.length;
    name.textContent = ready ? '이 Mac' : state === 'checking' ? 'Mac 확인 중' : '이 Mac';
    if (ready) return;
    connect.disabled = state === 'checking';
    connect.textContent = state === 'checking' ? '확인 중' : state === 'connect' ? '연결' : '다시 시도';
    description.textContent = state === 'checking' ? '이 Mac과 연결하고 있어요.' : state === 'connect'
      ? '자주 쓰는 앱과 Mac 사용량을 한눈에.' : 'Mac 연결을 확인해 주세요.';
    connectHint.textContent = detail || (state === 'checking' ? '' : 'Mac에서 Start AION.command 실행');
    connectHint.title = connectHint.textContent;
  }
  function metric(element, label, value, detail) {
    const valid = validPercent(value);
    const display = valid ? `${Math.round(value)}%` : '—';
    element.querySelector('strong').textContent = display;
    element.style.setProperty('--jm-level', valid ? `${value}%` : '0%');
    const text = valid ? `${label} ${display}${detail ? ` · ${detail}` : ''}` : `${label} 사용량 확인 중`;
    element.title = text;
    element.setAttribute('aria-label', text);
  }
  function showSample(sample) {
    const used = sample.memoryUsed, totalBytes = sample.memoryTotal;
    const capacity = Number.isFinite(used) && Number.isFinite(totalBytes) && used >= 0 && used <= totalBytes && totalBytes > 0
      ? `${(used / 2 ** 30).toFixed(1)} / ${+(totalBytes / 2 ** 30).toFixed(1)} GB` : '';
    metric(cpu, 'CPU', sample.cpu, '전체 프로세서 사용량');
    metric(memory, 'RAM', sample.memory, capacity);
  }
  function clearTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }
  function accessLost(error) {
    if (error?.code !== 'ACCESS') return false;
    authorized = false;
    epoch++;
    clearTimer();
    setState('connect', error.message || '연결 권한을 다시 허용해 주세요.');
    return true;
  }
  function schedule(delay) {
    clearTimer();
    if (active() && authorized) timer = setTimeout(() => { timer = null; void poll(); }, delay);
  }
  function syncIconInterest() {
    wantedIcons = new Set([...favorites, ...(dialog.open ? draft : [])].map(app => app.id));
    for (const [key, url] of icons) {
      if (!wantedIcons.has(key)) { URL.revokeObjectURL(url); icons.delete(key); }
    }
  }
  function getIcon(appId) {
    if (icons.has(appId)) return Promise.resolve(icons.get(appId));
    if (iconPending.has(appId)) return iconPending.get(appId);
    if (!active() || !authorized || failedIcons.has(appId) || !wantedIcons.has(appId)) return Promise.resolve(null);
    const request = Promise.resolve().then(() => {
      if (!active() || !authorized || !wantedIcons.has(appId)) return null;
      return client.icon(appId);
    }).then(url => {
      if (!url) return null;
      if (disposed || !wantedIcons.has(appId)) { URL.revokeObjectURL(url); return null; }
      icons.set(appId, url);
      return url;
    }).catch(error => {
      if (active() && authorized) accessLost(error);
      if (!disposed) failedIcons.add(appId);
      return null;
    }).finally(() => iconPending.delete(appId));
    iconPending.set(appId, request);
    return request;
  }
  function fillIcon(container, app) {
    container.textContent = Array.from(app.name.trim())[0]?.toUpperCase() || '•';
    container.setAttribute('aria-hidden', 'true');
    void getIcon(app.id).then(url => {
      if (!url || disposed || !container.isConnected || !wantedIcons.has(app.id)) return;
      const image = make(doc, 'img');
      image.alt = '';
      image.onload = () => {
        if (!disposed && container.isConnected && wantedIcons.has(app.id)) container.replaceChildren(image);
      };
      image.src = url;
    });
  }
  async function launch(app, button) {
    if (button.disabled) return;
    button.disabled = true;
    tell(`${app.name} 실행 중…`);
    try {
      const result = await client.open(app.id);
      if (!result?.ok) throw new Error('앱을 열지 못했습니다.');
      tell(`${app.name} 실행 요청을 보냈어요.`);
    } catch (error) {
      if (active() && authorized) accessLost(error);
      tell(`${app.name}: ${error?.message || '앱을 열지 못했습니다.'}`);
    } finally { if (!disposed && button.isConnected) button.disabled = false; }
  }
  function renderLaunchers() {
    syncIconInterest();
    launchers.replaceChildren();
    for (const app of favorites) {
      const button = make(doc, 'button', 'jm-app');
      button.type = 'button';
      button.title = app.name;
      button.setAttribute('aria-label', `${app.name} 열기`);
      const tile = make(doc, 'span', 'jm-icon');
      button.append(tile);
      launchers.append(button);
      fillIcon(tile, app);
      button.addEventListener('click', () => { void launch(app, button); });
    }
    if (favorites.length && favorites.length < LIMIT) {
      const add = make(doc, 'button', 'jm-empty-slot', '+');
      add.type = 'button';
      add.title = '빠른 실행에 앱 추가';
      add.setAttribute('aria-label', add.title);
      add.addEventListener('click', () => edit.click());
      launchers.append(add);
    }
    launchers.hidden = !favorites.length;
    appMessage.hidden = Boolean(favorites.length);
    if (!favorites.length) appMessage.textContent = catalog ? '표시할 앱이 없습니다.' : '앱 목록을 불러오는 중…';
  }
  function applySaved() {
    if (!catalog) return;
    const saved = readSaved();
    automatic = !Array.isArray(saved) || !catalog.apps.some(app => saved.includes(app.id));
    favorites = chooseApps(catalog, saved);
    edit.disabled = !catalog.apps.length;
    renderLaunchers();
  }
  async function loadCatalog(force = false) {
    if (!active() || !authorized || catalogPending || (!force && (catalog || Date.now() < catalogRetryAt))) return;
    catalogPending = true;
    const turn = epoch;
    try {
      const data = await client.apps();
      if (!active() || turn !== epoch) return;
      if (!data || !Array.isArray(data.apps)) throw new Error('앱 목록을 불러오지 못했습니다.');
      catalog = { apps: data.apps.filter(app => app && typeof app.id === 'string' && typeof app.name === 'string' && app.name.trim()),
        recommended: Array.isArray(data.recommended) ? data.recommended : [] };
      catalogRetryAt = 0;
      applySaved();
    } catch (error) {
      if (!active() || turn !== epoch) return;
      if (accessLost(error)) return;
      catalogRetryAt = Date.now() + 60_000;
      if (!catalog) {
        appMessage.hidden = false;
        appMessage.textContent = error?.message || '앱 목록을 불러오지 못했습니다.';
        const retry = make(doc, 'button', 'jm-app-retry', '다시 불러오기');
        retry.type = 'button';
        retry.addEventListener('click', () => { appMessage.textContent = '앱 목록을 불러오는 중…'; void loadCatalog(true); });
        appMessage.append(' ', retry);
      }
    } finally { catalogPending = false; }
  }
  async function poll() {
    if (!active() || !authorized) return;
    if (statusPending) { pollRequested = true; return; }
    statusPending = true;
    const turn = epoch;
    let delay = POLL_MS;
    try {
      const sample = await client.status();
      if (!active() || turn !== epoch) return;
      if (!sample || (sample.cpu !== null && !validPercent(sample.cpu)) || !validPercent(sample.memory)) throw new Error('Mac 상태를 확인하지 못했습니다.');
      const wasOffline = root.dataset.jmState !== 'ready';
      failures = 0;
      showSample(sample);
      setState('ready');
      if (wasOffline) { failedIcons.clear(); renderLaunchers(); }
      if (!catalog || wasOffline) void loadCatalog(wasOffline);
      if (sample.cpu === null && mayResample) { delay = 1000; mayResample = false; }
      else if (sample.cpu !== null) mayResample = true;
    } catch (error) {
      if (!active() || turn !== epoch) return;
      if (accessLost(error)) return;
      failures++;
      mayResample = true;
      const detail = error?.message;
      setState('offline', `Start AION.command 실행${detail ? ` · ${detail}` : ''}`);
      connectHint.title = connectHint.textContent;
      delay = Math.min(120_000, 15_000 * 2 ** Math.min(failures - 1, 3));
    } finally {
      statusPending = false;
      if (active() && authorized) {
        if (pollRequested || turn !== epoch) { pollRequested = false; schedule(0); }
        else schedule(delay);
      }
    }
  }
  async function checkAccess() {
    if (!active()) return;
    if (accessPending) { restartAccess = true; return; }
    accessPending = true;
    const turn = epoch;
    try {
      const allowed = await client.hasAccess();
      if (!active() || turn !== epoch) return;
      authorized = Boolean(allowed);
      if (!authorized) { clearTimer(); setState('connect'); return; }
      setState('checking');
      void poll();
    } catch (error) {
      if (!active() || turn !== epoch) return;
      authorized = false;
      setState('connect', error?.message || 'Mac에서 Start AION.command 실행');
    } finally {
      accessPending = false;
      if (restartAccess && active()) { restartAccess = false; void checkAccess(); }
    }
  }
  function requestConnection() {
    if (accessPending || disposed) return;
    if (authorized) { clearTimer(); setState('checking'); void poll(); return; }
    // Keep the permission call in the click stack for Chromium extension prompts.
    let request;
    try { request = client.requestAccess(); }
    catch (error) { setState('connect', error?.message || '연결 권한을 확인해 주세요.'); return; }
    accessPending = true;
    setState('checking');
    Promise.resolve(request).then(allowed => {
      if (disposed) return;
      authorized = Boolean(allowed);
      if (!authorized) { setState('connect', '연결 권한을 허용해 주세요.'); return; }
      if (active()) void poll();
    }).catch(error => {
      if (!disposed) { authorized = false; setState('connect', error?.message || '연결 권한을 확인해 주세요.'); }
    }).finally(() => {
      accessPending = false;
      if (restartAccess && active()) { restartAccess = false; void checkAccess(); }
    });
  }
  function renderResults() {
    const query = normalize(search.value);
    const chosen = new Set(draft.map(app => app.id));
    const matches = catalog.apps.filter(app => {
      const bundle = String(app.bundle || '').toLowerCase();
      return normalize(`${app.name} ${bundle} ${ALIASES.get(bundle) || ''}`).includes(query);
    });
    results.replaceChildren();
    for (const app of matches.slice(0, 80)) {
      const button = make(doc, 'button', 'jm-result');
      button.type = 'button';
      button.disabled = chosen.has(app.id);
      const initial = make(doc, 'span', 'jm-result-mark', Array.from(app.name.trim())[0]?.toUpperCase() || '•');
      initial.setAttribute('aria-hidden', 'true');
      const label = make(doc, 'span', 'jm-result-name', app.name);
      const action = make(doc, 'span', 'jm-result-action', button.disabled ? '선택됨' : draft.length < LIMIT ? '추가' : replacement?.id === app.id ? '취소' : '교체');
      button.append(initial, label, action);
      if (draft.length === LIMIT && !button.disabled) button.setAttribute('aria-pressed', String(replacement?.id === app.id));
      button.addEventListener('click', () => {
        if (draft.length < LIMIT) { draft.push(app); draftAutomatic = false; replacement = null; }
        else replacement = replacement?.id === app.id ? null : app;
        renderEditor();
        if (replacement) selected.querySelector('button')?.focus();
        else search.focus();
      });
      results.append(button);
    }
    if (!matches.length) results.append(make(doc, 'p', 'jm-no-results', '일치하는 앱이 없습니다.'));
    else if (matches.length > 80) results.append(make(doc, 'p', 'jm-no-results', '더 보려면 앱 이름으로 검색해 주세요.'));
  }
  function renderEditor() {
    syncIconInterest();
    selected.replaceChildren();
    for (const [index, app] of draft.entries()) {
      const button = make(doc, 'button', 'jm-selected-app');
      button.type = 'button';
      button.title = replacement ? `${app.name} 대신 ${replacement.name} 추가` : `${app.name} 제거`;
      button.setAttribute('aria-label', button.title);
      const tile = make(doc, 'span', 'jm-choice-icon');
      button.append(tile, make(doc, 'span', 'jm-choice-name', app.name), make(doc, 'span', 'jm-choice-action', replacement ? '↻' : '×'));
      selected.append(button);
      fillIcon(tile, app);
      button.addEventListener('click', () => {
        if (replacement) { draft[index] = replacement; replacement = null; }
        else draft.splice(index, 1);
        draftAutomatic = false;
        renderEditor();
        search.focus();
      });
    }
    for (let count = draft.length; count < LIMIT; count++) {
      const empty = make(doc, 'span', 'jm-selected-empty', '+');
      empty.setAttribute('aria-hidden', 'true');
      selected.append(empty);
    }
    total.textContent = `${draft.length} / ${LIMIT}`;
    recommend.setAttribute('aria-pressed', String(draftAutomatic));
    note.textContent = replacement ? `‘${replacement.name}’을 넣을 자리를 선택하세요.` : draftAutomatic
      ? '자동 추천 목록입니다. 선택한 앱을 누르면 제거할 수 있어요.' : draft.length === LIMIT
        ? '다른 앱의 교체를 누른 뒤 바꿀 자리를 선택하세요.' : '선택한 앱을 누르면 목록에서 제거됩니다.';
    save.disabled = !draft.length || Boolean(replacement);
    renderResults();
  }
  edit.addEventListener('click', () => {
    if (!catalog?.apps.length || dialog.open) return;
    draft = [...favorites];
    draftAutomatic = automatic;
    replacement = null;
    search.value = '';
    dialog.showModal();
    renderEditor();
    search.focus();
  });
  d('.jm-dialog-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { replacement = null; draft = []; syncIconInterest(); });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  });
  recommend.addEventListener('click', () => {
    draft = chooseApps(catalog, null);
    draftAutomatic = true;
    replacement = null;
    search.value = '';
    renderEditor();
  });
  search.addEventListener('input', () => {
    replacement = null;
    renderEditor();
    results.scrollTop = 0;
  });
  save.addEventListener('click', () => {
    if (!draft.length || replacement) return;
    try {
      if (draftAutomatic) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, JSON.stringify(draft.map(app => app.id)));
    } catch { note.textContent = '브라우저 저장 공간을 사용할 수 없습니다.'; return; }
    automatic = draftAutomatic;
    favorites = [...draft];
    renderLaunchers();
    dialog.close();
    win?.dispatchEvent(new Event('jarvis-launcher-change'));
    tell('빠른 실행 목록을 저장했어요.');
  });
  connect.addEventListener('click', requestConnection);
  function onStorage(event) {
    if (!event || event.key === undefined || event.key === STORAGE_KEY || event.key === null) applySaved();
  }
  function visibilityChanged() {
    epoch++;
    clearTimer();
    if (active()) void checkAccess();
  }
  win?.addEventListener('storage', onStorage);
  win?.addEventListener('jarvis-launcher-change', onStorage);
  doc.addEventListener('visibilitychange', visibilityChanged);
  let observer;
  if (typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver(entries => {
      const next = entries[0]?.isIntersecting !== false;
      if (next !== intersecting) { intersecting = next; visibilityChanged(); }
    });
    observer.observe(root);
  }
  setState('checking');
  if (active()) void checkAccess();
  return () => {
    if (disposed) return;
    disposed = true;
    epoch++;
    clearTimer();
    clearTimeout(feedbackTimer);
    observer?.disconnect();
    win?.removeEventListener('storage', onStorage);
    win?.removeEventListener('jarvis-launcher-change', onStorage);
    doc.removeEventListener('visibilitychange', visibilityChanged);
    if (dialog.open) dialog.close();
    dialog.remove();
    for (const url of icons.values()) URL.revokeObjectURL(url);
    icons.clear();
    wantedIcons.clear();
    root.replaceChildren();
    root.classList.remove('jm-widget');
    root.removeAttribute('data-jm-state');
    root.removeAttribute('aria-label');
  };
}
