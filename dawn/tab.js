import { createStore } from './store.js';
import { getWeather, searchCities, defaultCity } from './weather.js';
import { mountEarth } from './earth.js';
import { icon } from './icons.js';

const $ = id => document.getElementById(id);
const ext = location.protocol === 'chrome-extension:';
const el = (tag, text) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
};
function button(title, name, action) {
  const node = el('button', name ? undefined : title);
  if (name) icon(node,name);
  node.title = title;
  node.setAttribute('aria-label',title);
  node.type = 'button';
  node.onclick = action;
  return node;
}
function preference(name, value) {
  try {
    if (value === undefined) return localStorage.getItem('dawn-ui-' + name);
    localStorage.setItem('dawn-ui-' + name, value);
  } catch {}
}
for (const node of document.querySelectorAll('[data-icon]')) icon(node, node.dataset.icon);
for (const close of document.querySelectorAll('.close')) close.onclick = () => close.closest('dialog').close();
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.onclick = event => {
    const r = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)) dialog.close();
  };
}
if (ext) {
  $('mac-link').href = 'http://127.0.0.1:4317/?design=dawn';
  $('mac-link').title = '이 컴퓨터에서 실행 중인 JARVIS 열기';
}
let noticeTimer;
function message(text) {
  const node = $('notice');
  (document.querySelector('dialog[open]') || document.body).append(node);
  node.hidden = false;
  node.textContent = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { node.hidden = true; }, 4000);
}
const pad = n => String(n).padStart(2,'0');
const dateFormat = new Intl.DateTimeFormat('ko-KR',{month:'long', day:'numeric', weekday:'long'});
function clock() {
  if (document.hidden) return;
  const now = new Date();
  $('date').textContent = dateFormat.format(now);
  $('time').textContent = pad(now.getHours()) + ':' + pad(now.getMinutes());
  $('seconds').textContent = pad(now.getSeconds());
  document.querySelector('.scale').style.setProperty('--seconds',now.getSeconds()/60*100+'%');
}
clock();
setInterval(clock,1000);
const earth = mountEarth($('earth'), 'dawn.webp');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
function motion() {
  const enabled = !reduced.matches && preference('motion') !== 'off';
  $('motion').disabled = reduced.matches;
  $('motion').title = reduced.matches ? '시스템 동작 줄이기 사용 중' : enabled ? '배경 일시 정지' : '배경 재생';
  $('motion').setAttribute('aria-label',$('motion').title);
  icon($('motion'),enabled ? 'pause' : 'play');
  earth.setMotion(enabled);
}
$('motion').onclick = () => { preference('motion', preference('motion') === 'off' ? 'on' : 'off'); motion(); };
reduced.addEventListener('change',motion);
motion();

let weatherId = 0;
async function showWeather(city, force = false) {
  const id = ++weatherId;
  $('city').textContent = city.name;
  $('temp').textContent = '—°';
  $('description').textContent = '날씨 확인 중';
  $('details').textContent = '';
  $('weather-info').textContent = city.name + ' 날씨를 확인합니다.';
  try {
    const w = await getWeather(city,{force});
    if (id !== weatherId) return;
    const time = new Date(w.updatedAt).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'});
    icon($('conditions'), w.icon);
    $('temp').textContent = Math.round(w.temp)+'°';
    $('description').textContent = w.description + (w.stale ? ' · 이전 예보 ' + time : '');
    $('details').textContent = '최고 ' + Math.round(w.high) + '°   최저 ' + Math.round(w.low) + '°  ·  강수 ' + w.rain + '%';
    $('weather-info').textContent = city.name + ' · ' + time + ' 기준 · 오늘 최대 강수 확률 ' + w.rain + '%';
  } catch {
    if (id !== weatherId) return;
    icon($('conditions'),'unknown');
    $('description').textContent = '날씨 연결 지연';
    $('details').textContent = '눌러서 다시 확인';
    $('weather-info').textContent = '날씨를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.';
  }
}
$('weather').onclick = () => {
  $('city-results').replaceChildren();
  $('city-name').value = '';
  $('cities').showModal();
};
$('retry').onclick = () => showWeather(data.city || defaultCity,true);
let searchId = 0;
$('find-city').onsubmit = async e => {
  e.preventDefault();
  const id = ++searchId;
  const results = $('city-results');
  results.textContent = '도시 검색 중…';
  try {
    const cities = await searchCities($('city-name').value.trim());
    if (id !== searchId) return;
    results.replaceChildren(...cities.map(city => button([city.name, city.region].filter(Boolean).join(' · '),null,async () => {
      if (await commit({...data,city})) $('cities').close();
    })));
    if (!cities.length) results.textContent = '다른 도시명이나 영문 이름으로 검색해 보세요.';
  } catch { results.textContent = '검색할 수 없습니다. 잠시 후 다시 시도하세요.'; }
};

const samples = [
  ['기본','ChatGPT','https://chatgpt.com/'], ['기본','Google Drive','https://drive.google.com/'],
  ['기본','Gmail','https://mail.google.com/'], ['디자인','Figma','https://www.figma.com/'],
  ['AI','Higgsfield','https://higgsfield.ai/'], ['dev','GitHub','https://github.com/'],
  ['레퍼런스','GitHub Star History','https://www.star-history.com/'],
  ['영상','Dreamina','https://dreamina.capcut.com/'], ['영상','Pika','https://pika.art/'],
];
const starter = {groups:['기본','디자인','위디비','AI','dev','레퍼런스','영상'], links:samples.map(([group,title,url])=>({group,title,url})),city:null};
let data, active = preference('group') ?? '기본', list = preference('view') === 'list', state, writing = false;
const store = createStore(receive);
function receive(result) {
  const previous = data;
  state = result;
  const next = result.data || previous || starter;
  const links = next.links.map(link => ({...link,group:link.group || '기본'}));
  const groups = [...new Set([...(next.groups || []), ...links.map(link => link.group)])];
  if (!groups.length) groups.push('기본');
  const candidate = {links,groups,city:next.city};
  if (JSON.stringify(candidate) !== JSON.stringify(data)) data = candidate;
  if (active && !groups.includes(active)) active = groups[0];
  if (!previous || JSON.stringify(previous.city) !== JSON.stringify(data.city)) showWeather(data.city || defaultCity);
  if (previous !== data) render();
  $('import-short').lastChild.textContent = state.data ? '기존 즐겨찾기 가져오기' : '예시 링크 · 내 즐겨찾기 가져오기';
  syncControls();
}
async function commit(next, options) {
  if (writing) return false;
  writing = true;
  try {
    const result = await store.save(next,options);
    if ('latestData' in result) {
      receive(await store.refresh());
      message(result.message);
      return false;
    }
    receive(result);
    if (result.mode === 'error') { message(result.message); return false; }
    if (result.mode === 'conflict' || result.mode === 'permission') message('로컬에 저장했습니다. 동기화 상태를 확인하세요.');
    return true;
  } finally { writing = false; }
}

// Chrome returns a generic globe for missing icons. Retain the site's
// colored initial when the locally cached icon is identical to that fallback.
function iconPath(url) {
  const path = new URL(chrome.runtime.getURL('/_favicon/'));
  path.searchParams.set('pageUrl',url);
  path.searchParams.set('size','64');
  return path.href;
}
function pixels(img) {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 12;
    canvas.getContext('2d').drawImage(img,0,0,12,12);
    return canvas.toDataURL();
  } catch { return null; }
}
const fallbackIcon = ext ? new Promise(resolve => {
  const sample = new Image();
  sample.onload = () => resolve(pixels(sample));
  sample.onerror = () => resolve(null);
  sample.src = iconPath('https://dawn.invalid/');
}) : null;

function favicon(url, host) {
  const mark = el('span',host[0].toUpperCase());
  mark.className = 'mark';
  mark.style.setProperty('--hue', [...host].reduce((h,c) => (h*23+c.codePointAt(0))%360,0));
  if (ext) {
    const img = new Image();

    img.alt = '';
    img.loading = 'lazy';
    img.onload = async () => {
      if (pixels(img) === await fallbackIcon) return img.remove();
      mark.firstChild?.remove();
      img.style.opacity = '1';
    };
    img.onerror = () => img.remove();
    img.src = iconPath(url);
    mark.append(img);
  }
  return mark;
}
function choose(group) {
  active = group;
  preference('group',group);
  $('query').value = '';
  render();
}
const normalize = text => text.normalize('NFKC').toLowerCase().replace(/\s+/gu,'');
function render() {
  document.body.classList.toggle('dense',data.links.length>3);
  const key = normalize($('query').value);
  const current = key ? '' : active;
  const tabs = ['', ...data.groups].map(group => {
    const tab = button(group || '전체',null,() => choose(group));
    tab.setAttribute('aria-pressed', String(group === current));
    return tab;
  });
  $('groups').replaceChildren(...tabs);
  const results = [];
  data.links.forEach((item, index) => {
    const {title,url,group} = item;
    if (current && group !== current) return;
    if (key && !normalize([title, url, group, item.folder].join(' ')).includes(key)) return;
    const host = new URL(url).hostname.replace(/^www\./i,'');
    const site = el('div');
    site.className = 'site';
    const anchor = el('a');
    anchor.href = url;
    anchor.rel = 'noreferrer noopener';
    anchor.title = url;
    const copy = el('span');
    copy.className = 'copy';
    copy.append(el('strong',title),el('small',[host, current ? '' : group, item.folder].filter(Boolean).join('  ·  ')));
    anchor.append(favicon(url,host),copy);
    site.append(anchor,button(title + ' 편집','more',() => edit(index)));
    results.push(site);
  });
  $('count').textContent = results.length;
  $('items').replaceChildren(...results);
  $('items').classList.toggle('list',list);
  icon($('view'),list ? 'grid' : 'list');
  $('view').title = list ? '카드로 보기' : '한 줄에 하나씩 보기';
  $('view').setAttribute('aria-label',$('view').title);
  $('empty').hidden = results.length > 0;
  $('empty').textContent = key ? '일치하는 즐겨찾기가 없습니다.' : '아직 즐겨찾기가 없습니다.';
  if (!key && !results.length) $('empty').append(button('첫 링크 추가','plus',() => edit()));
}
$('view').onclick = () => { list = !list; preference('view',list ? 'list':'cards'); render(); };
$('query').oninput = render;
document.addEventListener('keydown',e => {
  if (document.querySelector('dialog[open]') || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
  if (document.activeElement === $('query')) {
    if (e.key === 'Enter' && $('query').value.trim()) $('items').querySelector('a')?.click();
    if (e.key === 'Escape') { choose(active); $('query').blur(); }
  } else if (e.key === '/') { e.preventDefault(); $('query').focus(); }
});
let editing;
function edit(index = -1) {
  editing = data.links[index];
  $('edit-heading').textContent = editing ? '즐겨찾기 편집' : '즐겨찾기 추가';
  $('url').value = editing?.url || '';
  $('label').value = editing?.title || '';
  $('category').replaceChildren(...data.groups.map(g => new Option(g,g)));
  $('category').value = editing?.group || active || data.groups[0];
  $('category').disabled = !!editing?.folder;
  $('remove').hidden = !editing;
  $('remove').textContent = '삭제';
  $('editor').showModal();
}
$('add').onclick = () => edit();
$('edit-form').onsubmit = async e => {
  e.preventDefault();
  let address = $('url').value.trim();
  if (!/^[a-z][\w+.-]*:/i.test(address)) address = 'https://' + address;
  let url;
  try {
    url = new URL(address);
    if (!['https:','http:'].includes(url.protocol) || url.username || url.password || url.href.length>4096) throw new Error();
  } catch { return message('로그인 정보가 없는 http 또는 https 주소를 입력하세요.'); }
  const group = $('category').value;
  const item = {...editing,title:$('label').value.trim() || url.hostname, url:url.href, group};
  const links = [...data.links];
  if ((!editing || editing.url!==item.url || editing.group!==item.group) && links.some(entry => entry !== editing && entry.url === item.url && entry.group === group)) return message('이미 이 그룹에 있는 주소입니다.');
  if (editing) {
    if (!links.includes(editing)) return message('다른 탭에서 변경했습니다. 편집 창을 다시 열어 주세요.');
    links[links.indexOf(editing)] = item;
  } else links.push(item);
  if (await commit({...data,links})) { $('editor').close(); choose(group); }
};
$('remove').onclick = async () => {
  if ($('remove').textContent === '삭제') { $('remove').textContent = '삭제 확인'; return; }
  if (await commit({...data,links:data.links.filter(link => link !== editing)})) $('editor').close();
};

function manage() {
  const {groups,links} = data;
  $('group-list').replaceChildren(...groups.map((group,i) => {
    const row = el('form');
    row.className = 'row';
    const input = el('input');
    input.value = group;
    input.maxLength = 120;
    input.setAttribute('aria-label',group+' 이름');
    async function change(next, options) {
      if (data.groups !== groups) return manage();
      if (await commit({...data,...next},options)) manage();
    }
    function move(delta) {
      if (!groups[i+delta]) return;
      const order = [...groups];
      order.splice(i,1);
      order.splice(i+delta,0,group);
      return change({groups:order});
    }
    row.onsubmit = async e => {
      e.preventDefault();
      const name = input.value.trim();
      if (name === group) return;
      if (!validGroup(name)) return;
      await change({groups:groups.map(g => g === group ? name : g),links:links.map(link => link.group === group ? {...link,group:name} : link)}, {rename:{from:group, to:name}});
      if (data.groups.includes(name)) choose(name);
    };
    const remove = button(group+' 삭제','x',() => change({groups:groups.filter(g => g!==group)}));
    remove.disabled = groups.length===1 || links.some(link => link.group === group);
    const up = button(group+' 위로','up',() => move(-1)), down = button(group+' 아래로','down',() => move(1));
    up.disabled = i===0;
    down.disabled = i===groups.length-1;
    row.append(input,button('이름 저장','check',() => row.requestSubmit()),up,down,remove);
    return row;
  }));
}
function validGroup(name) {
  if (!name || name==='전체' || data.groups.includes(name)) { message('겹치지 않는 그룹 이름을 입력하세요.'); return false; }
  return true;
}
$('new-group').onsubmit = async e => {
  e.preventDefault();
  const name = $('name').value.trim();
  if (!validGroup(name)) return;
  if (await commit({...data,groups:[...data.groups,name]})) { choose(name); manage(); $('name').value = ''; }
};
$('group-edit').onclick = () => { manage(); $('manage').showModal(); };

function syncControls() {
  const {mode,remoteData} = state;
  $('sync').dataset.mode = mode;
  $('sync').querySelector('span').textContent = {local:'동기화',synced:'폴더 연결됨',permission:'권한 확인',conflict:'충돌 확인',error:'저장 확인'}[mode];
  $('sync-state').textContent = {local:'이 브라우저에 저장',synced:'동기화 폴더 연결됨',permission:'폴더 접근 권한 필요',conflict:'두 목록이 다릅니다',error:'저장 상태 확인'}[mode];
  $('sync-message').textContent = state.message;
  const actions = $('sync-actions');
  actions.replaceChildren();
  function action(label, method, warning) {
    actions.append(button(label,null,async () => {
      if (warning && !window.confirm(warning)) return;
      const result = await store[method]();
      receive(result);
    }));
  }
  if (mode==='permission') action('권한 허용','reconnect');
  if (mode==='conflict') {
    if (remoteData) action('폴더 목록 사용 ('+remoteData.links.length+')','useRemote','이 브라우저의 목록을 폴더 내용으로 교체할까요?');
    action('이 기기 목록 사용 ('+data.links.length+')','useLocal','폴더의 목록을 이 기기 내용으로 교체할까요?');
  } else action(mode==='local' ? '동기화 폴더 선택':'폴더 변경','connect');
  if (mode!=='local') {
    action('다시 확인','refresh');
    action('연결 해제','disconnect');
  }
}
initImport();

function initImport() {
  $('sync').onclick = () => $('preferences').showModal();
  $('pick').onclick = () => $('file').click();
  $('import-short').onclick = () => $('preferences').showModal();
  $('export').onclick = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify({links:data.links,groups:data.groups}, null, 2)],{type:'application/json'}));
    const a = el('a');
    a.href = url;
    a.download = 'Dawn-bookmarks.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url),10000);
  };
  let incoming, fileContent;
  function clearImport() {
    incoming = null;
    fileContent = null;
    $('file').value = $('pass').value = '';
    $('unlock').hidden = $('preview').hidden = true;
  }
  $('preferences').onclose = clearImport;
  async function parseImport(password) {
    const file = fileContent;
    try {
      const {readFavorites} = await import('./imports.js');
      const result = await readFavorites(file,password);
      if (!fileContent || fileContent !== file) return;
      if (result.locked) {
        $('unlock').hidden = false;
        $('pass').focus();
        return;
      }
      $('unlock').hidden = true;
      fileContent = null;
      incoming = result;
      $('preview').hidden = false;
      $('import-count').textContent = '그룹 '+result.groups.length+'개 · 즐겨찾기 '+result.links.length+'개. 같은 그룹의 중복 주소는 건너뜁니다.';
      $('merge').textContent = state.data ? '기존 목록에 추가' : '예시 대신 가져오기';
    } catch (error) { message(error.message || '파일을 확인하세요.'); }
  }
  $('file').onchange = async () => {
    const file = $('file').files[0];
    if (!file) return;
    clearImport();
    if (file.size>20*1024*1024) return message('20MB 이하의 백업을 선택해 주세요.');
    try { fileContent = await file.text(); await parseImport(''); }
    catch { message('파일을 읽을 수 없습니다.'); }
  };
  $('unlock').onsubmit = e => {
    e.preventDefault();
    const value = $('pass').value;
    $('pass').value = '';
    return parseImport(value);
  };
  $('merge').onclick = async () => {
    const links = state.data ? [...data.links] : [];
    const groups = [...new Set([...(state.data ? data.groups : []),...incoming.groups])];
    const key = link => JSON.stringify([link.group,link.url]);
    const seen = new Set(links.map(key));
    for (const link of incoming.links) {
      if (!seen.has(key(link))) links.push(link);
      seen.add(key(link));
    }
    if (links.length > 1000 || groups.length > 500) return message('즐겨찾기 1,000개와 그룹 500개까지 지원합니다.');
    if (await commit({...data,links,groups})) {
      choose(incoming.groups[0] || '');
      $('preferences').close();
      message('즐겨찾기를 가져왔습니다.');
    }
  };
}

async function refresh() {
  if (document.hidden || writing || document.querySelector('dialog[open]')) return;
  receive(await store.refresh());
}
receive(await store.load());
setInterval(() => { if (!document.hidden) showWeather(data.city || defaultCity); },600000);
setInterval(() => { if (state.mode === 'synced') refresh(); },30000);
document.addEventListener('visibilitychange',() => { clock(); refresh(); });
window.addEventListener('focus',refresh);
