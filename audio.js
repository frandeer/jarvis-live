export function rms(samples) {
  if (!samples.length) return 0;
  let sum = 0;
  for (const value of samples) sum += value * value;
  return Math.sqrt(sum / samples.length);
}

export function smoothValue(current, target, dt, softness = 0.65) {
  const tau = target > current ? 0.025 + softness * 0.065 : 0.06 + softness * 0.5;
  return current + (target - current) * (1 - Math.exp(-Math.max(0, dt) / tau));
}

export function spectrumBands(spectrum, sampleRate, fftSize, count = 96) {
  const out = new Float32Array(count);
  const low = 70, high = Math.min(12000, sampleRate / 2);
  for (let i = 0; i < count; i++) {
    const first = Math.max(1, Math.floor(low * (high / low) ** (i / count) * fftSize / sampleRate));
    const last = Math.min(spectrum.length - 1, Math.max(first, Math.floor(low * (high / low) ** ((i + 1) / count) * fftSize / sampleRate)));
    let peak = 0;
    for (let j = first; j <= last; j++) peak = Math.max(peak, spectrum[j] / 255);
    out[i] = peak;
  }
  return out;
}

export class Microphone {
  constructor(onEnd) { this.onEnd = onEnd; this.generation = 0; this.stream = null; this.context = null; this.analyser = null; }
  stop() {
    this.generation++;
    this.source?.disconnect();
    this.stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
    const context = this.context;
    this.stream = this.context = this.analyser = this.source = null;
    if (context && context.state !== 'closed') context.close().catch(() => {});
  }
  async start(deviceId = '') {
    this.stop();
    const generation = this.generation;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('UNSUPPORTED');
    const context = new AudioContext();
    this.context = context;
    try {
      await context.resume();
      if (generation !== this.generation) return false;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: false }, video: false });
      if (generation !== this.generation) { stream.getTracks().forEach(track => track.stop()); return false; }
      this.stream = stream;
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.5;
      analyser.minDecibels = -90;
      analyser.maxDecibels = -18;
      this.source = context.createMediaStreamSource(stream);
      this.source.connect(analyser);
      // Never connect microphone input to speakers; analysis is local and silent.
      this.analyser = analyser;
      this.wave = new Float32Array(analyser.fftSize);
      this.spectrum = new Uint8Array(analyser.frequencyBinCount);
      stream.getAudioTracks()[0].onended = () => { this.stop(); this.onEnd(); };
      return true;
    } catch (error) {
      if (generation !== this.generation) return false;
      this.stop();
      throw error;
    }
  }
  sample() {
    if (!this.analyser) return { rms: 0, bands: new Float32Array(96) };
    this.analyser.getFloatTimeDomainData(this.wave);
    this.analyser.getByteFrequencyData(this.spectrum);
    return { rms: rms(this.wave), bands: spectrumBands(this.spectrum, this.context.sampleRate, this.analyser.fftSize) };
  }
}
