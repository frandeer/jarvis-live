export class AppAudio {
  constructor(onStatus) {
    this.onStatus = onStatus;
    this.generation = 0;
    this.events = null;
    this.ready = false;
    this.lastPacket = 0;
    this.captureId = null;
    this.reconnectTimer = null;
    this.level = { rms: 0, bands: new Float32Array(96) };
  }
  async availability() {
    const response = await fetch('/api/bridge/status');
    if (!response.ok) return false;
    return (await response.json()).available;
  }
  async resume(captureId) {
    if (typeof captureId !== 'string' || !captureId) return false;
    return this.start({ resumeOnly: true, captureId });
  }
  async start({ resumeOnly = false, captureId = null } = {}) {
    this.stop(false);
    const generation = this.generation;
    this.ready = false;
    const events = new EventSource('/api/bridge/events');
    this.events = events;
    let starting = true;
    events.onmessage = event => {
      if (generation !== this.generation) return;
      const packet = JSON.parse(event.data);
      if (packet.type === 'level') {
        if (!Number.isFinite(packet.rms) || !Array.isArray(packet.bands) || packet.bands.length !== 96) return;
        this.lastPacket = performance.now();
        this.level = { rms: packet.rms, bands: Float32Array.from(packet.bands) };
      } else if (packet.type === 'status') {
        if (resumeOnly && packet.captureId !== captureId && !['idle', 'stopped', 'stopping', 'error'].includes(packet.phase)) return;
        if (starting && ['idle', 'error', 'stopped', 'stopping'].includes(packet.phase)) return;
        this.ready = packet.phase === 'connected';
        if (this.ready) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
        this.captureId = packet.captureId || null;
        this.onStatus(packet);
      }
    };
    try {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('로컬 오디오 연결이 응답하지 않습니다.')), 5000);
        events.onopen = () => { clearTimeout(timeout); resolve(); };
        events.onerror = () => { clearTimeout(timeout); reject(new Error('로컬 오디오 연결을 열 수 없습니다.')); };
      });
      if (generation !== this.generation) return;
      events.onerror = () => {
        if (generation !== this.generation) return;
        this.ready = false;
        this.onStatus({ phase: 'reconnecting', captureId: this.captureId, message: '기존 연결 복구 중' });
        if (!this.reconnectTimer) this.reconnectTimer = setTimeout(() => {
          if (generation !== this.generation || this.ready) return;
          this.onStatus({ phase: 'error', message: '오디오 연결이 끊겼습니다. 다시 연결해 주세요.' });
          this.stop(!resumeOnly);
        }, 7000);
      };
      const response = await fetch(resumeOnly ? '/api/bridge/status' : '/api/bridge/start', resumeOnly ? { cache: 'no-store' } : { method: 'POST', headers: { 'X-Aion-Control': '1' } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '앱 오디오를 연결할 수 없습니다.');
      starting = false;
      if (generation !== this.generation) return;
      if (resumeOnly && (data.phase !== 'connected' || data.captureId !== captureId)) { this.stop(false); return false; }
      this.captureId = data.captureId || null;
      if (!this.ready) { this.ready = data.phase === 'connected'; this.onStatus(data); }
      return this.ready;
    } catch (error) {
      if (generation !== this.generation) return;
      this.stop(!resumeOnly);
      throw error;
    }
  }
  sample() {
    if (!this.ready || performance.now() - this.lastPacket > 500) return { rms: 0, bands: new Float32Array(96) };
    return this.level;
  }
  stop(notify = true) {
    clearTimeout(this.reconnectTimer); this.reconnectTimer = null;
    const active = !!this.events;
    this.generation++;
    this.ready = false;
    this.captureId = null;
    this.events?.close();
    this.events = null;
    this.level = { rms: 0, bands: new Float32Array(96) };
    if (notify && active) fetch('/api/bridge/stop', { method: 'POST', headers: { 'X-Aion-Control': '1' }, keepalive: true }).catch(() => {});
  }
}
