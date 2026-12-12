const STORAGE_KEY = 'jarvis-launcher-v1';
const LIMIT = 6;
const normalize = text => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
const shortNames = new Map([
  ['Google Chrome', 'Chrome'], ['QuickTime Player', 'QuickTime'],
  ['Chrome 원격 데스크톱', '원격 접속'], ['Chrome Remote Desktop', 'Remote'],
]);

export function selectApps({apps, recommended}, saved) {
  const lookup = new Map(apps.map(app => [app.id, app]));
  const resolve = ids => [...new Set(ids)].map(id => lookup.get(id)).filter(Boolean).slice(0,LIMIT);
  const pinned = Array.isArray(saved) ? resolve(saved) : [];
  if (pinned.length) return pinned;
  return resolve([...recommended, ...lookup.keys()]);
}

export function setupLauncher(onChange, launch) {
  const $ = id => document.getElementById(id);
  const grid = document.querySelector('.apps');
  const dialog = $('app-editor');
  const note = $('editor-note');
  const search = $('app-search');
  const save = $('save-apps');
  let catalog, favorites = [], draft = [], pending, replacement;
  let automatic = true, useRecommendations = true;
  const aliases = new Map([['com.citrolabs.ego.lite','이고라이트 에고라이트'], ['com.mitchellh.ghostty','고스티'], ['com.google.Chrome','크롬']]);

  function fill(button, app, withIcon = true) {
    button.title = app.name;
    const label = document.createElement('span');
    label.textContent = app.name;
    label.className = 'app-label';
    if (withIcon) {
      const tile = document.createElement('span');
      tile.className = 'app-tile';
      tile.ariaHidden = 'true';
      tile.textContent = Array.from(app.name)[0].toUpperCase();
      const icon = new Image();
      icon.alt = '';
      icon.onload = () => tile.replaceChildren(icon);
      icon.src = '/api/mac/icon/' + encodeURIComponent(app.id);
      button.append(tile);
    }
    button.append(label);
  }
  function apply(list) {
    favorites = list;
    grid.replaceChildren(...list.map(app => {
      const button = document.createElement('button');
      button.dataset.open = app.id;
      fill(button, app);
      button.setAttribute('aria-label', app.name);
      button.lastElementChild.textContent = shortNames.get(app.name) || app.name;
      button.onclick = () => launch(app);
      return button;
    }));
    onChange(list);
  }

  function renderMatches() {
    const query = normalize(search.value);
    const results = $('app-results');
    const matches = catalog.apps.filter(app => normalize(app.name + ' ' + (aliases.get(app.bundle) || '')).includes(query));
    const selected = new Set(draft.map(app => app.id));
    results.replaceChildren(...matches.map(app => {
      const button = document.createElement('button');
      button.disabled = selected.has(app.id);
      button.className = 'match';
      fill(button, app, false);
      const action = document.createElement('span');
      const replacing = replacement?.id === app.id;
      if (draft.length === LIMIT && !button.disabled) button.setAttribute('aria-pressed', String(replacing));
      action.textContent = button.disabled ? '선택됨' : draft.length < LIMIT ? '+' : replacing ? '취소' : '교체';
      button.append(action);
      button.onclick = () => {
        if (draft.length < LIMIT) {
          draft.push(app);
          useRecommendations = false;
        }
        else replacement = replacing ? null : app;
        renderDraft();
        if (replacement) $('chosen-apps').querySelector('button').focus();
        else search.focus();
      };
      return button;
    }));
    if (!matches.length) results.textContent = '일치하는 앱이 없습니다.';
  }
  function renderDraft() {
    $('chosen-apps').replaceChildren(...draft.map((app, index) => {
      const row = document.createElement('li');
      fill(row, app);
      if (replacement) {
        const replace = document.createElement('button');
        replace.className = 'replace';
        replace.textContent = '이 자리에';
        replace.setAttribute('aria-label', app.name + ' 대신 ' + replacement.name + ' 추가');
        replace.onclick = () => {
          draft[index] = replacement;
          useRecommendations = false;
          replacement = null;
          renderDraft();
          search.focus();
        };
        row.append(replace);
        return row;
      }
      for (const [symbol, label, delta] of [['↑','위로',-1],['↓','아래로',1],['×','삭제',0]]) {
        const button = document.createElement('button');
        button.textContent = symbol;
        button.title = app.name + ' ' + label;
        button.setAttribute('aria-label',button.title);
        button.disabled = index + delta < 0 || index + delta >= draft.length;
        button.onclick = () => {
          useRecommendations = false;
          draft.splice(index,1);
          if (delta) draft.splice(index + delta,0,app);
          renderDraft();
          if (!delta) search.focus();
          else {
            const next = $('chosen-apps').children[index + delta];
            (next.querySelector('[title="' + CSS.escape(button.title) + '"]:enabled') || next.querySelector('button:enabled')).focus();
          }
        };
        row.append(button);
      }
      return row;
    }));
    $('app-total').textContent = draft.length + ' / ' + LIMIT;
    $('recommended').setAttribute('aria-pressed', String(useRecommendations));
    note.textContent = replacement ? '‘' + replacement.name + '’을 넣을 자리를 선택하세요.' :
      useRecommendations ? '자동 추천 중입니다. 앱을 바꾸거나 순서를 조정해 저장하면 목록이 고정됩니다.' :
      draft.length === LIMIT ? '앱을 검색하고 교체를 누르면 원하는 자리에 넣을 수 있습니다.' :
      draft.length ? '저장하면 이 브라우저의 모든 디자인에 적용됩니다.' : '앱을 하나 이상 선택하세요.';
    save.disabled = !draft.length || !!replacement;
    renderMatches();
  }
  async function load() {
    const response = await fetch('/api/mac/apps', {headers:{'X-Aion-Control':'1'}, cache:'no-store'});
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (!data.apps?.length) throw new Error();
    catalog = data;
    let saved;
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch {}
    automatic = !Array.isArray(saved) || !catalog.apps.some(app => saved.includes(app.id));
    apply(selectApps(catalog, saved));
  }
  function ensureLoaded() {
    if (!pending) {
      grid.setAttribute('aria-busy','true');
      pending = load().catch(() => {
        pending = null;
        note.textContent = '설치 앱을 불러올 수 없습니다. 창을 닫고 다시 시도해 주세요.';
      }).finally(() => grid.removeAttribute('aria-busy'));
    }
    return pending;
  }
  $('edit-apps').onclick = async () => {
    search.value = '';
    dialog.showModal();
    if (!catalog) {
      note.textContent = '이 Mac의 앱을 확인하고 있습니다…';
      save.disabled = $('recommended').disabled = true;
      await ensureLoaded();
      if (!catalog || !dialog.open) return;
    }
    $('recommended').disabled = false;
    replacement = null;
    useRecommendations = automatic;
    draft = [...favorites];
    renderDraft();
    search.focus();
  };
  search.oninput = () => {
    if (!catalog) return;
    if (replacement) {
      replacement = null;
      renderDraft();
    } else renderMatches();
    $('app-results').scrollTop = 0;
  };
  $('editor-close').onclick = () => dialog.close();
  $('recommended').onclick = () => {
    replacement = null;
    useRecommendations = true;
    draft = selectApps(catalog, null);
    search.value = '';
    renderDraft();
  };
  save.onclick = () => {
    if (!draft.length || replacement) return;
    try {
      if (useRecommendations) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY,JSON.stringify(draft.map(app => app.id)));
    }
    catch { note.textContent = '브라우저 저장 공간을 사용할 수 없습니다.'; return; }
    automatic = useRecommendations;
    apply([...draft]);
    dialog.close();
  };
  ensureLoaded();
}
