import { setupDesignSwitcher } from './design-switcher.js';
import { setupLauncher } from './launcher.js';
import { memoryCapacity, startTelemetry } from './telemetry.js';
import { drawHorizon } from './horizon.js';
import { parseCommand, commandSuggestions } from './commands.js';

const $ = id => document.getElementById(id);
const input = $('command');
const actions = $('actions');
const voiceButton = $('read-aloud');
const countdown = $('countdown');
const apps = { finder:'Finder', safari:'Safari', notes:'메모', calendar:'캘린더', calculator:'계산기', music:'음악' };
const synth = window.speechSynthesis;
function localVoice() {
  const voices = synth?.getVoices().filter(v => v.localService && /^ko(-|_|$)/i.test(v.lang)) || [];
  return voices.find(v => v.default) || voices.find(v => /Yuna|유나/i.test(v.name)) || voices[0];
}
let deadline = 0;
let interval;
let busy = false;
let favorites = [];
const parse = text => parseCommand(text, favorites);

function reply(message) {
  $('reply').textContent = message;
  if (voiceButton.ariaPressed !== 'true') return;
  const voice = localVoice();
  if (!voice) return;
  const speech = new SpeechSynthesisUtterance(message);
  speech.voice = voice;
  speech.lang = voice.lang;
  synth.cancel();
  synth.speak(speech);
}

localVoice();
voiceButton.onclick = () => {
  if (voiceButton.ariaPressed === 'true') {
    voiceButton.ariaPressed = 'false';
    synth.cancel();
    reply('음성 답변을 껐습니다.');
  } else if (localVoice()) {
    voiceButton.ariaPressed = 'true';
    reply('이제 답변을 읽어 드릴게요.');
  } else reply('브라우저에서 이 Mac의 한국어 음성을 찾지 못했습니다.');
};

function duration(seconds) {
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return parts.map((n,i) => n ? n + ['시간','분','초'][i] : '').filter(Boolean).join(' ') || '0초';
}
function clearTimer() {
  clearInterval(interval);
  deadline = 0;
  countdown.hidden = true;
  updateSuggestions();
}
function remaining() { return Math.max(0, Math.ceil((deadline - Date.now()) / 1000)); }
function tick() {
  const seconds = remaining();
  if (seconds) countdown.textContent = duration(seconds) + ' ×';
  else {
    clearTimer();
    reply('설정한 시간이 지났습니다.');
  }
}
countdown.onclick = () => { clearTimer(); reply('타이머를 취소했습니다.'); };

const app = $('app');
const historyDialog = $('history-dialog');
const historyPanel = document.querySelector('.activity');
const expand = $('expand-feed');

function setFocus(active) {
  app.classList.toggle('focus', active);
  $('focus-mode').setAttribute('aria-pressed', String(active));
  $('focus-mode').title = active ? '집중 모드 종료' : '집중 모드';
}
$('focus-mode').onclick = () => setFocus(!app.classList.contains('focus'));

function expandHistory() {
  if (historyDialog.open) return historyDialog.close();
  historyDialog.append(historyPanel);
  expand.setAttribute('aria-expanded','true');
  expand.title = '작업 기록 닫기';
  expand.setAttribute('aria-label', expand.title);
  historyDialog.showModal();
  $('task-feed').focus();
}
expand.onclick = expandHistory;
historyDialog.onclose = () => {
  $('connection-panel').prepend(historyPanel);
  expand.setAttribute('aria-expanded','false');
  expand.title = '작업 기록 펼치기';
  expand.setAttribute('aria-label', expand.title);
  if (app.classList.contains('focus')) input.focus();
  else expand.focus({preventScroll:true});
};
for (const dialog of [actions, historyDialog]) {
  dialog.onclick = event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  };
}
function showCommands() {
  actions.showModal();
  actions.scrollTop = 0;
  $('shortcuts').setAttribute('aria-expanded','true');
}
actions.onclose = () => $('shortcuts').setAttribute('aria-expanded','false');
$('actions-close').onclick = () => actions.close();
$('shortcuts').onclick = showCommands;
document.addEventListener('keydown', e => {
  if (e.isComposing || document.querySelector('dialog[open]')) return;
  if ((e.metaKey || e.ctrlKey) && e.code === 'KeyK') {
    e.preventDefault();
    input.focus();
  } else if (e.key === 'Escape' && app.classList.contains('focus')) setFocus(false);
});

async function run({type, id, seconds}) {
  if (busy) return;
  switch (type) {
    case 'help': showCommands(); return reply('앱 실행, 시스템 조회, 타이머와 화면 제어를 할 수 있어요.');
    case 'date': return reply('오늘은 ' + new Date().toLocaleDateString('ko-KR', {dateStyle:'full'}) + '입니다.');
    case 'settings': return $('settings-open').click();
    case 'focus': case 'unfocus':
      setFocus(type === 'focus');
      return reply(type === 'focus' ? '집중 모드입니다. Esc를 누르면 돌아옵니다.' : '기본 화면입니다.');
    case 'customize': return $('edit-apps').click();
    case 'history': return expandHistory();
    case 'usage': {
      const rows = Array.from(document.querySelectorAll('.usage-row'), row => row.firstChild.textContent + ' ' + row.querySelector('strong').textContent);
      return reply(rows.length ? rows.join(' · ') + ' · ' + $('usage-note').textContent : '아직 Codex 사용량 조회값이 없습니다.');
    }
    case 'time': return reply('지금은 ' + new Date().toLocaleTimeString('ko-KR', {hour:'numeric',minute:'numeric'}) + '입니다.');
    case 'remaining': return reply(deadline ? duration(remaining()) + ' 남았습니다.' : '진행 중인 타이머가 없습니다.');
    case 'cancel': return deadline ? countdown.click() : reply('진행 중인 타이머가 없습니다.');
    case 'timer':
      if (deadline) return reply('기존 타이머를 취소한 뒤 다시 설정해 주세요.');
      deadline = Date.now() + seconds * 1000;
      countdown.hidden = false;
      updateSuggestions();
      tick();
      interval = setInterval(tick, 1000);
      return reply(duration(seconds) + ' 타이머를 시작했습니다. 이 탭을 열어 두세요.');
    case 'open': case 'status': break;
    default: return reply('아직 이 요청을 이해하지 못했어요. ‘명령어 보기’에서 예시를 선택해 주세요.');
  }
  busy = true;
  $('send').disabled = true;
  input.readOnly = true;
  try {
    if (type === 'status') $('reply').textContent = 'Mac 상태를 확인하고 있습니다…';
    let response = type === 'status'
      ? await fetch('/api/mac/status')
      : await fetch('/api/mac/open/' + encodeURIComponent(id), {method:'POST',headers:{'X-AION-Control':'1'}});
    let data = await response.json();
    if (type === 'status' && response.ok && data.cpu == null) {
      await new Promise(resolve => setTimeout(resolve, 650));
      response = await fetch('/api/mac/status');
      data = await response.json();
    }
    if (!response.ok) return reply(data.error || '요청을 처리하지 못했습니다.');
    if (type === 'open') return reply((favorites.find(app => app.id === id)?.name || apps[id]) + ' 실행을 요청했습니다.');
    const cpu = data.cpu == null ? '측정 중' : Math.round(data.cpu) + '%';
    reply('CPU ' + cpu + ' · 메모리 ' + (memoryCapacity(data) || data.memory + '%') + ' · 가동 시간 ' + duration(Math.floor(data.uptime)));
  } catch {
    reply('Mac에 연결할 수 없습니다. 로컬 서버를 확인해 주세요.');
  } finally {
    busy = false;
    $('send').disabled = false;
    input.readOnly = false;
  }
}

const groups = [
  ['Mac과 시간', ['맥 상태', '오늘 날짜', '몇 시야', '코덱스 사용량']],
  ['앱 열기', Object.values(apps).map(name => name + ' 열어줘')],
  ['타이머', ['5분 타이머', '1분 30초 뒤 알려줘', '타이머 남은 시간', '타이머 취소']],
  ['화면 제어', ['빠른 실행 편집', '집중 모드 켜줘', '기본 화면', '작업 기록 보여줘', '설정 열어줘']],
];
for (const [heading, examples] of groups) {
  const group = document.createElement('section');
  const title = document.createElement('h3');
  title.textContent = heading;
  group.append(title);
  for (const example of examples) {
    const button = document.createElement('button');
    button.textContent = example;
    button.dataset.command = example;
    group.append(button);
  }
  actions.append(group);
}
const suggestions = document.querySelector('.suggestions');
const defaults = [...suggestions.querySelectorAll('button')].slice(0,2);
function updateSuggestions() {
  const hints = commandSuggestions(input.value, !!deadline, favorites);
  for (const button of defaults) button.hidden = !!hints.length;
  for (const button of suggestions.querySelectorAll('[data-hint]')) button.remove();
  for (const hint of hints) {
    const button = document.createElement('button');
    button.dataset.hint = '';
    button.textContent = hint;
    button.onclick = () => {
      if (busy) return;
      input.value = '';
      updateSuggestions();
      run(parse(hint));
    };
    suggestions.insertBefore(button, suggestions.lastElementChild);
  }
}
input.addEventListener('input', updateSuggestions);

for (const button of document.querySelectorAll('[data-command],[data-open]')) {
  button.onclick = () => {
    if (busy) return;
    if (actions.open) {
      actions.close();
      input.value = '';
      updateSuggestions();
    }
    run(button.dataset.open ? {type:'open', id:button.dataset.open} : parse(button.dataset.command));
  };
}
$('command-form').onsubmit = event => {
  event.preventDefault();
  if (busy) return;
  const command = parse(input.value.trim() || '도움말');
  if (command.type !== 'unknown') input.value = '';
  else input.select();
  updateSuggestions();
  run(command);
};

setupDesignSwitcher(app);
startTelemetry(app);
drawHorizon($('horizon'), app);

setupLauncher(list => {
  favorites = list;
  const group = actions.querySelectorAll('section')[1];
  group.querySelectorAll('button').forEach(button => button.remove());
  for (const item of list) {
    const button = document.createElement('button');
    button.dataset.command = button.textContent = item.name + ' 열어줘';
    button.onclick = () => {
      actions.close();
      run({type:'open', id:item.id});
    };
    group.append(button);
  }
  updateSuggestions();
}, item => run({type:'open', id:item.id}));

// The sunrise dial is local time. One illuminated mark per elapsed second.
const solarTime = $('solar-time');
const solarSeconds = $('solar-seconds');
const solarDate = $('solar-date');
const pad = n => String(n).padStart(2, '0');
const dateLabel = new Intl.DateTimeFormat('ko-KR',{month:'long',day:'numeric',weekday:'long'});
function updateDial() {
  if (document.hidden || app.dataset.design !== 'dawn') return;
  const now = new Date();
  const seconds = pad(now.getSeconds());
  const time = pad(now.getHours()) + ':' + pad(now.getMinutes());
  if (solarTime.textContent !== time) solarTime.textContent = time;
  solarTime.dateTime = time + ':' + seconds;
  const label = dateLabel.format(now);
  if (solarDate.textContent !== label) solarDate.textContent = label;
  solarSeconds.textContent = seconds;
  solarTime.parentElement.style.setProperty('--seconds', now.getSeconds());
}
app.addEventListener('designchange', updateDial);
document.addEventListener('visibilitychange', updateDial);
updateDial();
setInterval(updateDial, 1000);

// Load the moving horizon only on Dawn and follow the existing motion control.
let planet;
async function updateEarth() {
  const active = app.dataset.design === 'dawn';
  if (active && !planet) {
    const {mountEarth} = await import('./dawn/earth.js');
    planet ??= mountEarth(document.querySelector('#moving-dawn canvas'),'/dawn/dawn.webp');
  }
  planet?.setMotion(app.dataset.design === 'dawn' && $('motion').getAttribute('aria-pressed') !== 'false');
}
new MutationObserver(updateEarth).observe($('motion'), {attributes:true,attributeFilter:['aria-pressed']});
app.addEventListener('designchange',updateEarth);
updateEarth();
