import { VoiceScene } from './scene.js';
import { AppAudio } from './app-audio.js';
import { smoothValue } from './audio.js';
import { FRAME_INTERVAL_MS } from './render-timing.js';

const scene = new VoiceScene(document.getElementById('mini-scene'), { transparent: true });
const captureId = new URLSearchParams(location.search).get('capture');
const audio = new AppAudio(packet => {
  if (['idle', 'stopped', 'error'].includes(packet.phase)) audio.stop(false);
});
audio.resume(captureId).catch(() => {});
window.addEventListener('pagehide', () => audio.stop(false));
const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
let previous = performance.now(), time = 0, level = 0;
const bands = new Float32Array(96);
document.addEventListener('visibilitychange', () => { previous = performance.now(); });
function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  if (now - previous < FRAME_INTERVAL_MS) return;
  const dt = Math.min(0.08, (now - previous) / 1000); previous = now; time += dt;
  const sample = audio.sample();
  level = smoothValue(level, Math.min(1, Math.max(0, sample.rms - 0.003) * 8.1), dt);
  for (let i = 0; i < bands.length; i++) bands[i] = smoothValue(bands[i], sample.bands[i] * Math.min(1, level * 5), dt);
  scene.render({ dt, time, level, bands, motion });
}
requestAnimationFrame(frame);
