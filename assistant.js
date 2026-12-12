import { parseCommand } from './commands.js';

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

function menu(open) {
  actions.hidden = !open;
  $('shortcuts').setAttribute('aria-expanded', String(open));
}
$('shortcuts').onclick = () => menu(actions.hidden);
document.addEventListener('click', e => { if (!$('assistant').contains(e.target)) menu(false); });
document.addEventListener('keydown', e => {
  if (e.isComposing || document.querySelector('dialog[open]')) return;
  if ((e.metaKey || e.ctrlKey) && e.code === 'KeyK') {
    e.preventDefault();
    menu(false);
    input.focus();
  } else if (e.key === 'Escape' && !actions.hidden) {
    menu(false);
    input.focus();
  }
});

async function run({type, id, seconds}) {
  menu(false);
  switch (type) {
    case 'help': menu(true); return reply('명령을 선택하거나 직접 입력하세요.');
    case 'time': return reply('지금은 ' + new Date().toLocaleTimeString('ko-KR', {hour:'numeric',minute:'numeric'}) + '입니다.');
    case 'remaining': return reply(deadline ? duration(remaining()) + ' 남았습니다.' : '진행 중인 타이머가 없습니다.');
    case 'cancel': return deadline ? countdown.click() : reply('진행 중인 타이머가 없습니다.');
    case 'timer':
      if (deadline) return reply('기존 타이머를 취소한 뒤 다시 설정해 주세요.');
      deadline = Date.now() + seconds * 1000;
      countdown.hidden = false;
      tick();
      interval = setInterval(tick, 1000);
      return reply(duration(seconds) + ' 타이머를 시작했습니다. 이 탭을 열어 두세요.');
    case 'open': case 'status': break;
    default: return reply('지원하지 않는 명령입니다. 왼쪽 격자 버튼에서 명령을 확인하세요.');
  }
  busy = true;
  $('send').disabled = true;
  input.readOnly = true;
  try {
    if (type === 'status') $('reply').textContent = 'Mac 상태를 확인하고 있습니다…';
    let response = type === 'status'
      ? await fetch('/api/mac/status')
      : await fetch('/api/mac/open/' + id, {method:'POST',headers:{'X-AION-Control':'1'}});
    let data = await response.json();
    if (type === 'status' && response.ok && data.cpu == null) {
      await new Promise(resolve => setTimeout(resolve, 650));
      response = await fetch('/api/mac/status');
      data = await response.json();
    }
    if (!response.ok) return reply(data.error || '요청을 처리하지 못했습니다.');
    if (type === 'open') return reply(apps[id] + ' 실행을 요청했습니다.');
    const cpu = data.cpu == null ? '측정 중' : Math.round(data.cpu) + '%';
    reply('CPU ' + cpu + ' · 메모리 ' + Math.round(data.memory) + '% · 가동 시간 ' + duration(Math.floor(data.uptime)));
  } catch {
    reply('Mac에 연결할 수 없습니다. 로컬 서버를 확인해 주세요.');
  } finally {
    busy = false;
    $('send').disabled = false;
    input.readOnly = false;
  }
}

for (const [label,command] of [
  ...Object.entries(apps).map(([id,label]) => [label, {type:'open',id}]),
  ['맥 상태',{type:'status'}], ['현재 시각',{type:'time'}], ['5분 타이머',{type:'timer',seconds:300}]
]) {
  const button = document.createElement('button');
  button.textContent = label;
  button.onclick = () => { if (!busy) { input.focus(); run(command); } };
  actions.append(button);
}
$('command-form').onsubmit = event => {
  event.preventDefault();
  if (busy) return;
  const command = parseCommand(input.value.trim() || '도움말');
  if (command.type !== 'unknown') input.value = '';
  else input.select();
  run(command);
};
