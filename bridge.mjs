import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';

export function validLevel(value) {
  return value?.type === 'level' && Number.isFinite(value.rms) && value.rms >= 0 && value.rms <= 2 &&
    Array.isArray(value.bands) && value.bands.length === 96 && value.bands.every(band => Number.isFinite(band) && band >= 0 && band <= 1);
}

export class AudioBridge extends EventEmitter {
  constructor(executable, launch = spawn) {
    super();
    this.executable = executable;
    this.launch = launch;
    this.child = null;
    this.state = { phase: 'idle', source: '', message: '', captureId: null };
    this.lastLevelAt = 0;
    this.timeout = null;
    this.stopping = false;
    this.supported = process.platform === 'darwin' && existsSync(executable);
  }
  status() { return { type: 'status', available: this.supported, ...this.state }; }
  change(patch) { this.state = { ...this.state, ...patch }; this.emit('event', this.status()); }
  start() {
    if (!this.supported) throw new Error('오디오 연결 프로그램을 먼저 빌드해야 합니다.');
    if (this.child) { if (this.stopping) throw new Error('이전 연결이 종료되는 중입니다. 잠시 후 다시 시도해 주세요.'); return this.status(); }
    this.lastLevelAt = 0;
    this.change({ phase: 'starting', source: '', message: '', captureId: randomUUID() });
    const child = this.launch(this.executable, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    this.stopping = false;
    child.stdin.on('error', () => {});
    const lines = readline.createInterface({ input: child.stdout });
    lines.on('line', line => {
      if (line.length > 16000 || this.child !== child || this.stopping) return;
      try { this.receive(JSON.parse(line)); } catch { /* Nonprotocol output is never forwarded. */ }
    });
    child.stderr.on('data', () => {});
    child.on('error', () => this.change({ phase: 'error', message: '오디오 연결 프로그램을 실행할 수 없습니다.' }));
    child.on('close', () => {
      lines.close();
      if (this.child !== child) return;
      this.child = null;
      this.stopping = false;
      clearTimeout(this.timeout);
      if (this.state.phase !== 'error') this.change({ phase: 'idle', source: '', message: '', captureId: null });
    });
    this.timeout = setTimeout(() => {
      if (this.state.phase === 'starting' || this.state.phase === 'selecting') {
        this.change({ phase: 'error', message: '앱 선택이 완료되지 않아 연결을 종료했습니다. 다시 연결해 주세요.' });
        this.stop(true);
      }
    }, 120000);
    this.timeout.unref();
    return this.status();
  }
  receive(event) {
    if (validLevel(event)) {
      // Frames can precede the connected event while ScreenCaptureKit starts.
      if (this.state.phase !== 'connected') return;
      this.lastLevelAt = Date.now();
      this.emit('event', { type: 'level', rms: event.rms, bands: event.bands, at: this.lastLevelAt });
    } else if (event?.type === 'status') {
      if (this.state.phase === 'error' && event.phase === 'stopped') return;
      if (!['selecting', 'connected', 'stopped', 'error'].includes(event.phase)) return;
      if (event.phase === 'connected') clearTimeout(this.timeout);
      this.change({ phase: event.phase, source: String(event.source || this.state.source).slice(0, 160), message: String(event.message || '').slice(0, 500) });
    }
  }
  stop(preserveError = false) {
    clearTimeout(this.timeout);
    const child = this.child;
    if (!preserveError) this.change({ phase: child ? 'stopping' : 'idle', source: '', message: '', captureId: null });
    if (!child || this.stopping) return;
    this.stopping = true;
    child.stdin.end('stop\n');
    const timer = setTimeout(() => { if (this.child === child) child.kill('SIGTERM'); }, 1500);
    timer.unref();
  }
}
