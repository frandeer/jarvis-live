import { Microphone, smoothValue } from './audio.js';
import { VoiceScene } from './scene.js';
import { AppAudio } from './app-audio.js';
import { ActivityFeed, coreCaption, mixLevels } from './activity.js';
import { readResume, clearResume, saveResume } from './resume-state.js';
import { clockParts, taskIcon, TextTyper, microphoneMeter } from './presentation.js';
import { renderUsage } from './usage.js';
import { nextQuietSince, isIdleThrottled, shouldSkipFrame, nextActiveFrameTime, createRefreshTiming, resetRefreshTiming, updateRefreshTiming, nextAdaptiveQuality, resetAdaptiveQuality, ACTIVE_FRAME_INTERVAL_MS, FRAME_INTERVAL_MS } from './render-timing.js';

const SILENT_SAMPLE = Object.freeze({ rms: 0, bands: new Float32Array(96) });
const $ = id => document.getElementById(id);
const prefersReduced = matchMedia('(prefers-reduced-motion: reduce)');
const coreTyper = new TextTyper($('core-word'), () => prefersReduced.matches);
const titleTyper = new TextTyper($('task-state'), () => prefersReduced.matches);
const detailTyper = new TextTyper($('task-summary'), () => prefersReduced.matches);
let lastIcon = '';
let sessionAttempt = 0;
let startingSession = false;
let renderRevision = 0;
function wakeRendering() { renderRevision++; }
document.addEventListener('input', wakeRendering);
document.addEventListener('click', wakeRendering);
document.addEventListener('fullscreenchange', wakeRendering);
window.addEventListener('resize', wakeRendering);
prefersReduced.addEventListener('change', wakeRendering);
const micBars = Array.from({ length: 28 }, () => { const bar = document.createElement('i'); $('mic-bars').append(bar); return bar; });
const state = { mode: 'idle', level: 0, bands: new Float32Array(96), gain: 1.8, softness: 0.65, motion: !prefersReduced.matches, peak: -100, micEnabled: false, micPending: false, micLevel: 0, micMeter: 0, appLevel: 0 };
const mic = new Microphone(() => {
  state.micEnabled = state.micPending = false;
  setMode(['app', 'appconnecting'].includes(state.mode) ? state.mode : 'idle');
  showError('마이크 연결이 끊겼습니다. 입력 장치를 확인해 주세요.');
});
let lastBridgePhase = '';
const appAudio = new AppAudio(packet => {
  const labels = { starting: '연결 준비', selecting: '앱 선택 대기', connected: '앱 오디오 연결', reconnecting: '기존 연결 복구 중', stopping: '연결 종료 중', stopped: '연결 종료', idle: '연결 종료', error: '연결 오류' };
  $('connection-phase').textContent = labels[packet.phase] || '대기';
  if (packet.source) $('connected-source').textContent = packet.source;
  if (packet.phase !== lastBridgePhase) {
    addLog(labels[packet.phase] || packet.phase);
    lastBridgePhase = packet.phase;
  }
  if (packet.phase === 'connected') {
    if (packet.captureId) saveResume(sessionStorage, packet.captureId);
    setMode('app'); showError('');
  }
  else if (packet.phase === 'reconnecting') {
    if (packet.captureId) saveResume(sessionStorage, packet.captureId);
    setMode('appconnecting');
  }
  else if (packet.phase === 'error') {
    clearResume(sessionStorage);
    showError(`${packet.message || '앱 오디오 연결에 실패했습니다.'} macOS의 앱 선택과 캡처 권한을 확인해 주세요.`);
    appAudio.stop(); setMode(state.micEnabled ? 'live' : 'idle');
  } else if (packet.phase === 'stopped' || packet.phase === 'idle') { clearResume(sessionStorage); appAudio.stop(false); setMode(state.micEnabled ? 'live' : 'idle'); }
});
let pendingTaskScroll = false;
let autoFollowUntil = 0;
const activity = new ActivityFeed(event => {
  wakeRendering();
  const item = document.createElement('li'); item.dataset.status = event.status;
  const time = document.createElement('time');
  time.textContent = new Date(event.updatedAt).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit', hour12: true });
  const title = document.createElement('strong'); title.textContent = event.keyword;
  const detail = document.createElement('p'); detail.textContent = event.detail;
  item.append(time, title, detail); $('task-feed').append(item);
  while ($('task-feed').children.length > 20) $('task-feed').firstElementChild.remove();
  pendingTaskScroll = true;
  autoFollowUntil = performance.now() + 2000;
});
new ResizeObserver(() => {
  if (performance.now() < autoFollowUntil) $('task-feed').scrollTop = $('task-feed').scrollHeight;
}).observe($('task-feed'));
let visual;
try {
  visual = new VoiceScene($('scene'));
  if (visual.lowPower) addLog('하드웨어 가속 없음: 저전력 렌더로 전환');
}
catch {
  showError('그래픽 화면을 시작할 수 없습니다. 브라우저의 하드웨어 가속을 켜고 다시 열어 주세요.');
  $('mic').disabled = true;
  $('demo').disabled = true;
  $('app-audio').disabled = true;
}
window.lucide.createIcons();
try {
  const saved = localStorage.getItem('aion-glow');
  if (saved !== null && Number.isFinite(Number(saved))) {
    const value = Math.max(0, Math.min(200, Number(saved)));
    $('glow').value = String(value); $('glow-value').textContent = `${value}%`;
    visual?.setGlow(value / 100);
  }
} catch {}

function icon(id, name) {
  $(id).replaceChildren();
  const element = document.createElement('i');
  element.dataset.lucide = name;
  $(id).append(element);
  window.lucide.createIcons();
}
function showError(message) { $('error').textContent = message; $('error').hidden = !message; }
function addLog(message) {
  const item = document.createElement('li');
  const time = document.createElement('time');
  time.textContent = new Date().toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit', hour12: true });
  const text = document.createElement('span'); text.textContent = message;
  item.append(time, text); $('connection-log').prepend(item);
  while ($('connection-log').children.length > 12) $('connection-log').lastElementChild.remove();
}
function updateMicUI() {
  const label = state.micEnabled ? '마이크 끄기' : state.micPending ? '연결 취소' : '마이크 켜기';
  $('mic').setAttribute('aria-label', label); $('mic').title = label;
  $('mic').dataset.active = state.micEnabled;
  icon('mic', state.micEnabled ? 'mic-off' : state.micPending ? 'x' : 'mic');
  $('mic-quick').title = label;
  $('mic-quick').setAttribute('aria-label', label);
  $('mic-quick').setAttribute('aria-pressed', state.micEnabled);
  icon('mic-quick', state.micEnabled ? 'mic-off' : state.micPending ? 'x' : 'mic');
}
function setMode(mode) {
  wakeRendering();
  state.mode = mode;
  state.peak = -100;
  $('state-label').textContent = { idle: 'STANDBY', requesting: 'CONNECTING', live: 'LIVE INPUT', demo: 'DEMO SIGNAL', appconnecting: 'CONNECTING', app: 'APP AUDIO' }[mode];
  $('state-dot').className = `state-dot ${mode}`;
  $('source-label').textContent = { idle: 'INPUT OFF', requesting: 'PERMISSION', live: 'MICROPHONE', demo: 'SYNTHETIC', appconnecting: 'APP SELECTION', app: 'APP OUTPUT' }[mode];
  $('input-note').textContent = { idle: 'MICROPHONE OFF', requesting: 'AWAITING PERMISSION', live: 'LOCAL INPUT · NOT RECORDING', demo: 'DEMO · MICROPHONE OFF', appconnecting: 'WAITING FOR APP SELECTION', app: 'APP AUDIO · NOT RECORDING' }[mode];
  if (mode === 'app' && state.micEnabled) {
    $('state-label').textContent = 'DUAL AUDIO';
    $('source-label').textContent = 'MIC + APP';
    $('input-note').textContent = 'MIC + APP AUDIO · NOT RECORDING';
  }
  updateMicUI();
  $('demo').setAttribute('aria-pressed', mode === 'demo');
  const appActive = mode === 'app' || mode === 'appconnecting';
  $('app-audio').setAttribute('aria-pressed', appActive);
  $('app-audio').querySelector('span').textContent = appActive ? '연결 끊기' : '앱 연결';
  $('app-audio').title = appActive ? '앱 오디오 연결 끊기' : '앱 오디오 연결';
  const pending = startingSession || state.micPending || mode === 'appconnecting';
  const ready = mode === 'app' && state.micEnabled;
  $('quick-connect').setAttribute('aria-pressed', ready);
  $('quick-connect').querySelector('span').textContent = pending ? '취소' : ready ? '종료' : '시작';
  $('quick-connect').title = pending ? '시작 취소' : ready ? '음성 입력 모두 종료' : '마이크·앱 오디오·전체 화면 시작';
  $('device').disabled = state.micPending;
}

async function refreshDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const selected = $('device').value;
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter(item => item.kind === 'audioinput' && item.deviceId && item.deviceId !== 'default');
    $('device').replaceChildren(new Option('기본 마이크', ''));
    devices.forEach((device, i) => $('device').add(new Option(device.label || `마이크 ${i + 1}`, device.deviceId)));
    if ([...$('device').options].some(option => option.value === selected)) $('device').value = selected;
  } catch { /* Device discovery is optional; default input remains usable. */ }
}

async function startMicrophone() {
  showError('');
  state.micEnabled = false; state.micPending = true;
  setMode(['app', 'appconnecting'].includes(state.mode) ? state.mode : 'requesting');
  try {
    if (await mic.start($('device').value)) {
      state.micEnabled = true; state.micPending = false;
      setMode(['app', 'appconnecting'].includes(state.mode) ? state.mode : 'live');
      await refreshDevices();
      return true;
    }
  } catch (error) {
    state.micEnabled = state.micPending = false;
    setMode(['app', 'appconnecting'].includes(state.mode) ? state.mode : 'idle');
    const errors = {
      NotAllowedError: '마이크 권한이 차단되었습니다. 주소창의 사이트 설정에서 마이크를 허용해 주세요.',
      NotFoundError: '사용할 수 있는 마이크가 없습니다. 마이크를 연결해 주세요.',
      NotReadableError: '마이크를 사용할 수 없습니다. 다른 앱의 사용 여부를 확인해 주세요.',
      OverconstrainedError: '선택한 마이크가 연결되어 있지 않습니다. 다른 입력 장치를 선택해 주세요.',
      SecurityError: '이 브라우저에서 마이크 접근이 제한되어 있습니다.',
    };
    showError(errors[error.name] || (error.message === 'UNSUPPORTED' ? '마이크는 localhost 또는 HTTPS에서 지원되는 브라우저로 열어 주세요.' : '마이크 연결에 실패했습니다. 입력 장치와 브라우저 권한을 확인해 주세요.'));
    return false;
  }
}

$('mic').addEventListener('click', () => {
  if (state.micEnabled || state.micPending) {
    mic.stop(); state.micEnabled = state.micPending = false;
    setMode(['app', 'appconnecting'].includes(state.mode) ? state.mode : 'idle'); showError('');
  }
  else startMicrophone();
});
$('demo').addEventListener('click', () => { clearResume(sessionStorage); mic.stop(); state.micEnabled = state.micPending = false; appAudio.stop(); showError(''); setMode(state.mode === 'demo' ? 'idle' : 'demo'); });
$('app-audio').addEventListener('click', async () => {
  if (state.mode === 'app' || state.mode === 'appconnecting') {
    clearResume(sessionStorage);
    appAudio.stop(); setMode(state.micEnabled ? 'live' : 'idle');
    $('connection-phase').textContent = '연결 종료'; addLog('앱 오디오 연결 종료');
    return;
  }
  showError(''); $('settings').close(); setMode('appconnecting');
  $('connected-source').textContent = 'macOS에서 선택 대기';
  try { await appAudio.start(); }
  catch (error) { showError(error.message); setMode(state.micEnabled ? 'live' : 'idle'); $('connection-phase').textContent = '연결 오류'; addLog('연결 실패'); }
});
$('settings-open').addEventListener('click', () => $('settings').showModal());
$('mic-quick').addEventListener('click', () => $('mic').click());
$('mini-open').addEventListener('click', async () => {
  try {
    const response = await fetch('/api/mini/open', { method: 'POST', headers: { 'X-Aion-Control': '1' } });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '미니 창을 열 수 없습니다.');
    $('settings').close(); showError('');
  } catch (error) { $('settings').close(); showError(error.message); }
});
$('quick-connect').addEventListener('click', async () => {
  if (startingSession || state.micPending || state.mode === 'appconnecting' || (state.mode === 'app' && state.micEnabled)) {
    sessionAttempt++; startingSession = false;
    clearResume(sessionStorage); mic.stop(); appAudio.stop();
    state.micEnabled = state.micPending = false;
    setMode('idle'); return;
  }
  const attempt = ++sessionAttempt;
  startingSession = true; showError('');
  // Both browser-gated operations are invoked directly within this single click.
  const microphone = state.micEnabled ? Promise.resolve(true) : startMicrophone();
  const fullscreen = !document.fullscreenElement && document.fullscreenEnabled ? $('app').requestFullscreen().catch(() => false) : Promise.resolve(true);
  setMode(state.mode);
  try {
    const [micReady, fullReady] = await Promise.all([microphone, fullscreen]);
    if (attempt !== sessionAttempt || !micReady) return;
    startingSession = false;
    if (!appAudio.ready) $('app-audio').click();
    if (fullReady === false) showError('음성 입력은 시작했지만 전체 화면은 허용되지 않았습니다. 전체 화면 버튼을 눌러 주세요.');
  } finally {
    if (attempt === sessionAttempt) { startingSession = false; setMode(state.mode); }
  }
});
$('quick-fullscreen').addEventListener('click', () => $('fullscreen').click());
$('settings-close').addEventListener('click', () => $('settings').close());
$('settings').addEventListener('click', event => { if (event.target === $('settings')) {
  const rect = $('settings').getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) $('settings').close();
} });
$('device').addEventListener('change', () => { if (state.micEnabled || state.micPending) startMicrophone(); });
$('gain').addEventListener('input', event => { state.gain = Number(event.target.value); $('gain-value').textContent = `${state.gain.toFixed(1)}×`; });
$('smooth').addEventListener('input', event => { state.softness = Number(event.target.value) / 100; $('smooth-value').textContent = `${event.target.value}%`; });
$('glow').addEventListener('input', event => {
  const value = Number(event.target.value);
  visual?.setGlow(value / 100); $('glow-value').textContent = `${value}%`;
  try { localStorage.setItem('aion-glow', String(value)); } catch {}
});
function updateMotion() {
  $('motion').setAttribute('aria-pressed', state.motion);
  $('motion').title = state.motion ? '배경 회전 끄기' : '배경 회전 켜기';
  $('motion').setAttribute('aria-label', $('motion').title);
}
$('motion').addEventListener('click', () => { state.motion = !state.motion; updateMotion(); });
prefersReduced.addEventListener('change', event => { state.motion = !event.matches; updateMotion(); });
$('fullscreen').addEventListener('click', async () => {
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await $('app').requestFullscreen(); }
  catch { showError('이 브라우저에서는 전체 화면을 사용할 수 없습니다.'); }
});
if (!document.fullscreenEnabled) { $('fullscreen').hidden = true; $('quick-fullscreen').hidden = true; }
document.addEventListener('fullscreenchange', () => {
  icon('fullscreen', document.fullscreenElement ? 'minimize' : 'maximize');
  $('fullscreen').title = document.fullscreenElement ? '전체 화면 나가기' : '전체 화면';
  $('fullscreen').setAttribute('aria-label', $('fullscreen').title);
  icon('quick-fullscreen', document.fullscreenElement ? 'minimize' : 'maximize');
  $('quick-fullscreen').title = $('fullscreen').title;
  $('quick-fullscreen').setAttribute('aria-label', $('fullscreen').title);
});
window.addEventListener('pagehide', () => {
  mic.stop(); state.micEnabled = state.micPending = false;
  if (appAudio.captureId && ['app', 'appconnecting'].includes(state.mode)) {
    saveResume(sessionStorage, appAudio.captureId);
    appAudio.stop(false);
  } else { clearResume(sessionStorage); appAudio.stop(); }
  setMode('idle');
});
async function restoreAppAudio() {
  const saved = readResume(sessionStorage);
  clearResume(sessionStorage);
  if (!saved) return;
  setMode('appconnecting');
  try {
    const resumed = await appAudio.resume(saved.captureId);
    if (resumed) addLog('새로고침 후 기존 연결 복구');
    else if (resumed === false && state.mode === 'appconnecting') setMode(state.micEnabled ? 'live' : 'idle');
  } catch { if (state.mode === 'appconnecting') setMode(state.micEnabled ? 'live' : 'idle'); }
}
restoreAppAudio();
setInterval(() => {
  if (appAudio.ready && appAudio.captureId) saveResume(sessionStorage, appAudio.captureId);
}, 2000);
window.addEventListener('pageshow', event => { if (event.persisted) restoreAppAudio(); });
navigator.mediaDevices?.addEventListener('devicechange', refreshDevices);
updateMotion();
refreshDevices();
window.addEventListener('resize', () => { pendingTaskScroll = true; });
function pollActivity() { if (!document.hidden) activity.poll(); }
pollActivity();
setInterval(pollActivity, 1000);
function updateClock() {
  if (document.hidden) return;
  const parts = clockParts(); $('clock-date').textContent = parts.date; $('clock-time').textContent = parts.time;
}
updateClock(); setInterval(updateClock, 250);
function refreshUsage() { if (!document.hidden) renderUsage($('usage-bars'), $('usage-note')); }
refreshUsage();
setInterval(refreshUsage, 30000);
appAudio.availability().then(available => {
  if (!available) { $('app-audio').disabled = $('quick-connect').disabled = true; $('app-audio').title = $('quick-connect').title = 'macOS 오디오 연결 프로그램이 필요합니다.'; }
}).catch(() => { $('app-audio').disabled = $('quick-connect').disabled = true; $('app-audio').title = $('quick-connect').title = '로컬 서버를 다시 시작해 주세요.'; });

let previous = performance.now(), elapsed = 0, uiElapsed = 0;
let quietSince = null, lastRenderRevision = renderRevision;
let activePrevious = previous;
const refreshTiming = createRefreshTiming();
let adaptiveQuality = null;
let drawingWidth = visual?.container.clientWidth ?? 0, drawingHeight = visual?.container.clientHeight ?? 0;
let drawingRatio = window.devicePixelRatio;
function resetDrawingTiming() {
  const width = visual?.container.clientWidth ?? 0, height = visual?.container.clientHeight ?? 0;
  if (width === drawingWidth && height === drawingHeight && window.devicePixelRatio === drawingRatio) return;
  drawingWidth = width; drawingHeight = height; drawingRatio = window.devicePixelRatio;
  adaptiveQuality = resetAdaptiveQuality(adaptiveQuality, visual?.qualityTier ?? adaptiveQuality?.tier ?? 0);
  if (visual && adaptiveQuality.tier !== visual.qualityTier) visual.setQualityTier(adaptiveQuality.tier);
}
window.addEventListener('resize', resetDrawingTiming);
if (visual) new ResizeObserver(resetDrawingTiming).observe(visual.container);
document.addEventListener('visibilitychange', () => {
  previous = activePrevious = performance.now(); quietSince = null; uiElapsed = 0;
  resetRefreshTiming(refreshTiming);
  adaptiveQuality = nextAdaptiveQuality(adaptiveQuality, previous, { visible: false, tier: visual?.qualityTier });
  if (document.hidden) return;
  wakeRendering(); pollActivity(); updateClock(); refreshUsage();
});
function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  if (window.devicePixelRatio !== drawingRatio) resetDrawingTiming();
  updateRefreshTiming(refreshTiming, now);
  // Keep checking input on skipped frames so fresh sound wakes the next render.
  const micSample = state.micEnabled ? mic.sample() : SILENT_SAMPLE;
  const appSample = state.mode === 'app' ? appAudio.sample() : SILENT_SAMPLE;
  const inputRms = Math.max(micSample.rms * 6, appSample.rms);
  const inputTarget = Math.min(1, Math.max(0, inputRms - 0.003) * state.gain * 4.5);
  const transitioning = startingSession || state.micPending || state.mode === 'requesting' || state.mode === 'appconnecting' || state.mode === 'demo'
    || $('core-word').classList.contains('typing') || $('task-state').classList.contains('typing') || $('task-summary').classList.contains('typing');
  quietSince = nextQuietSince(now, Math.max(inputTarget, state.level, state.micLevel, state.appLevel), transitioning, renderRevision !== lastRenderRevision, quietSince);
  lastRenderRevision = renderRevision;
  const active = !isIdleThrottled(now, quietSince);
  if (!active) {
    activePrevious = previous;
    adaptiveQuality = nextAdaptiveQuality(adaptiveQuality, now, { active: false, tier: visual?.qualityTier });
  }
  // A 15ms cap judders 72-100Hz screens; it stays on until the refresh estimate proves it unnecessary.
  const minInterval = visual?.lowPower ? FRAME_INTERVAL_MS : refreshTiming.capped ? ACTIVE_FRAME_INTERVAL_MS : 0;
  if (shouldSkipFrame(now, previous, quietSince, minInterval, activePrevious)) return;
  activePrevious = active && !visual?.lowPower ? nextActiveFrameTime(now, activePrevious) : now;
  const dt = Math.min(0.08, (now - previous) / 1000);
  previous = now; elapsed += dt; uiElapsed += dt;
  let sample = mixLevels(micSample, appSample);
  state.micLevel = smoothValue(state.micLevel, Math.min(1, Math.max(0, micSample.rms * 6 - 0.003) * state.gain * 4.5), dt, state.softness);
  state.micMeter = smoothValue(state.micMeter, microphoneMeter(micSample.rms), dt, 0.3);
  state.appLevel = smoothValue(state.appLevel, Math.min(1, Math.max(0, appSample.rms - 0.003) * state.gain * 4.5), dt, state.softness);
  if (state.mode === 'demo') {
    const phrase = Math.max(0, Math.sin(elapsed * 0.8)) * (0.4 + 0.6 * Math.sin(elapsed * 3.7) ** 2);
    sample.rms = phrase * 0.15;
    sample.bands = Float32Array.from({ length: 96 }, (_, i) => phrase * (0.35 + 0.65 * Math.sin(i * 0.13 + elapsed * 2) ** 2) * Math.exp(-i / 105));
  }
  const visualRms = state.mode === 'demo' ? sample.rms : inputRms;
  const target = Math.min(1, Math.max(0, visualRms - 0.003) * state.gain * 4.5);
  state.level = smoothValue(state.level, target, dt, state.softness);
  for (let i = 0; i < 96; i++) {
    const energy = Math.min(1, sample.bands[i] * Math.min(1, target * 5) * state.gain * 0.8);
    state.bands[i] = smoothValue(state.bands[i], energy, dt, state.softness);
  }
  visual?.render({ dt, time: elapsed, level: state.level, bands: state.bands, motion: state.motion });
  if (visual && !visual.transparent && !visual.lost) {
    adaptiveQuality = nextAdaptiveQuality(adaptiveQuality, now, { active, tier: visual.qualityTier });
    if (adaptiveQuality.tier !== visual.qualityTier) visual.setQualityTier(adaptiveQuality.tier);
  }
  if (uiElapsed > 0.08) {
    const db = sample.rms > 0.00001 ? 20 * Math.log10(sample.rms) : -100;
    state.peak = Math.max(db, state.peak - uiElapsed * 3);
    uiElapsed = 0;
    $('signal').innerHTML = `${db <= -96 ? '−∞' : db.toFixed(1)} <small>dBFS</small>`;
    $('peak-label').textContent = `PEAK ${state.peak <= -96 ? '−∞' : state.peak.toFixed(1)}`;
    $('hud-signal').innerHTML = $('signal').innerHTML;
    $('hud-peak').textContent = $('peak-label').textContent;
    $('hud-source').textContent = $('source-label').textContent;
    $('level-fill').style.transform = `scaleX(${state.level})`;
    $('activity-label').textContent = state.mode === 'demo' ? '데모 재생' : state.mode === 'app' ? state.level > 0.07 ? '출력 감지' : '출력 대기' : state.mode === 'appconnecting' ? '앱 선택 대기' : state.mode === 'live' ? state.level > 0.07 ? '신호 감지' : '듣는 중' : state.mode === 'requesting' ? '연결 중' : '대기';
    const task = activity.value();
    const caption = coreCaption({ demo: state.mode === 'demo', micActive: state.micEnabled, appActive: state.mode === 'app', micLevel: state.micLevel, appLevel: state.appLevel, requesting: state.micPending || state.mode === 'appconnecting', activity: task });
    $('core-caption').dataset.kind = caption.kind;
    $('core-eyebrow').textContent = caption.eyebrow;
    coreTyper.show(caption.text, caption.eyebrow === 'TASK UPDATE');
    const symbol = taskIcon(caption, task);
    if (symbol !== lastIcon) { lastIcon = symbol; icon('core-symbol', symbol); }
    $('core-task').hidden = !task || task.keyword === caption.text;
    $('core-task').textContent = task?.keyword || '';
    const latest = task || activity.latest;
    $('task-kicker').textContent = task ? task.status === 'complete' ? '최근 결과' : '현재 작업' : latest ? '최근 작업 알림' : '작업 알림';
    titleTyper.show(latest?.keyword || '새 작업 대기');
    detailTyper.show(latest?.detail || '');
    $('mic-monitor-state').textContent = state.micPending ? 'MIC CONNECTING' : state.micEnabled ? 'YOUR VOICE' : 'MIC OFF';
    $('mic-bars').setAttribute('aria-valuenow', Math.round(state.micMeter * 100));
    micBars.forEach((bar, i) => {
      const energy = state.micEnabled ? Math.min(1, (micSample.bands[Math.floor(i / micBars.length * 70)] || 0) * state.micMeter * 2.4) : 0;
      bar.style.transform = `scaleY(${0.08 + Math.sqrt(energy) * 0.92})`;
      bar.style.opacity = state.micEnabled ? String(0.3 + energy * 0.7) : '0.2';
    });
    if (pendingTaskScroll) { $('task-feed').scrollTop = $('task-feed').scrollHeight; pendingTaskScroll = false; }
  }
}
requestAnimationFrame(frame);

// Read-only diagnostics for local visual and audio-path verification.
window.aionDiagnostics = () => ({ mode: state.mode, level: state.level, bands: Array.from(state.bands), frame: visual?.frame || 0, center: visual?.root.position.toArray(), activeTracks: mic.stream?.getAudioTracks().filter(track => track.readyState === 'live').length || 0, motion: state.motion, micEnabled: state.micEnabled, micLevel: state.micLevel, appLevel: state.appLevel, task: activity.value()?.keyword || null });
